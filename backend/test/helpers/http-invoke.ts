import { INestApplication } from '@nestjs/common';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';

export interface HttpInvokeResponse {
  status: number;
  headers: Record<string, any>;
  json: any;
  text: string;
}

/**
 * Dispatches a simulated HTTP request straight through the Nest/Express pipeline
 * (routing, guards, Passport JWT strategy, ValidationPipe, exception filters)
 * without opening a TCP port.
 */
export async function invokeApp(
  app: INestApplication,
  path: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
    ip?: string;
  } = {},
): Promise<HttpInvokeResponse> {
  const expressApp = app.getHttpAdapter().getInstance();
  const method = (options.method ?? 'GET').toUpperCase();
  const payloadStr =
    options.body !== undefined ? JSON.stringify(options.body) : undefined;

  const socket = new PassThrough() as unknown as Socket;
  (socket as any).remoteAddress = options.ip ?? '127.0.0.1';
  (socket as any).encrypted = false;
  (socket as any).destroy = () => {};

  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = path;
  req.headers = {
    host: 'localhost',
    ...(payloadStr !== undefined
      ? {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payloadStr).toString(),
        }
      : {}),
    ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers ?? {}),
  };

  if (payloadStr !== undefined) {
    req.push(payloadStr);
  }
  req.push(null);

  const chunks: Buffer[] = [];
  const res = new ServerResponse(req);
  res.assignSocket(socket);

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  res.write = ((chunk: any, encoding?: any, cb?: any) => {
    if (chunk) {
      chunks.push(
        Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(String(chunk), (typeof encoding === 'string' ? encoding : 'utf8') as BufferEncoding),
      );
    }
    return origWrite(chunk, encoding, cb);
  }) as any;

  return new Promise<HttpInvokeResponse>((resolve) => {
    res.end = ((chunk?: any, encoding?: any, cb?: any) => {
      if (chunk) {
        chunks.push(
          Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(String(chunk), (typeof encoding === 'string' ? encoding : 'utf8') as BufferEncoding),
        );
      }
      const result = origEnd(chunk, encoding, cb);
      const text = Buffer.concat(chunks).toString('utf8');
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        json,
        text,
      });
      return result;
    }) as any;

    expressApp(req, res);
  });
}
