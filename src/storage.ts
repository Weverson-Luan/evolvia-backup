import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  S3Client,
  type _Object,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { createReadStream, createWriteStream } from "node:fs";
import { basename } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import type { Config } from "./config.js";

/** Cliente do Cloudflare R2 (API compatível com S3). */
export class R2Storage {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly prefix: string;

  constructor(r2: Config["r2"]) {
    this.client = new S3Client({
      region: "auto",
      endpoint: `https://${r2.accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: r2.accessKeyId,
        secretAccessKey: r2.secretAccessKey,
      },
    });
    this.bucket = r2.bucket;
    this.prefix = r2.prefix ? `${r2.prefix}/` : "";
  }

  keyFor(fileName: string): string {
    return `${this.prefix}${fileName}`;
  }

  /** Envia o arquivo (multipart para arquivos grandes) e confere o tamanho no R2. */
  async upload(localFile: string, expectedSize: number): Promise<string> {
    const key = this.keyFor(basename(localFile));

    await new Upload({
      client: this.client,
      params: { Bucket: this.bucket, Key: key, Body: createReadStream(localFile) },
      partSize: 16 * 1024 * 1024,
      queueSize: 4,
    }).done();

    const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    if (head.ContentLength !== expectedSize) {
      throw new Error(
        `Verificação falhou: local ${expectedSize} bytes, R2 ${head.ContentLength ?? "?"} bytes`,
      );
    }
    return key;
  }

  /** Lista todos os backups do prefixo, do mais antigo para o mais recente. */
  async list(): Promise<_Object[]> {
    const items: _Object[] = [];
    let token: string | undefined;
    do {
      const res = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: this.prefix, ContinuationToken: token }),
      );
      items.push(...(res.Contents ?? []));
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);

    return items.sort(
      (a, b) => (a.LastModified?.getTime() ?? 0) - (b.LastModified?.getTime() ?? 0),
    );
  }

  /** Apaga backups mais antigos que N dias. Retorna quantos foram removidos. */
  async deleteOlderThan(days: number): Promise<number> {
    if (days <= 0) return 0;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const old = (await this.list()).filter(
      (o) => o.Key && o.LastModified && o.LastModified.getTime() < cutoff,
    );

    // a API aceita até 1000 objetos por chamada
    for (let i = 0; i < old.length; i += 1000) {
      const batch = old.slice(i, i + 1000);
      await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: batch.map((o) => ({ Key: o.Key! })), Quiet: true },
        }),
      );
    }
    return old.length;
  }

  async download(key: string, destination: string): Promise<void> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!res.Body) throw new Error(`Objeto vazio: ${key}`);
    await pipeline(res.Body as Readable, createWriteStream(destination));
  }
}
