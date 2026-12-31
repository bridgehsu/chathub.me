import electron from 'electron';
import net from 'node:net';
import type { Session } from 'electron';

const { session, safeStorage, net: electronNet } = electron;

export interface NormalizedProxy {
  type: string;
  host: string;
  port: number;
  username: string;
  password?: string;
}

interface ProxyAuthInfo {
  isProxy?: boolean;
  host: string;
  port: number;
}

interface SocksRelay {
  port: number;
  close: () => void;
}

const PROXY_TYPES = ['http', 'https', 'socks5'];
const TEST_TIMEOUT = 12000;

// ---------- 校验与密码加密 ----------

export function normalizeProxy(input: Partial<NormalizedProxy> | null | undefined): NormalizedProxy | null {
  if (!input) return null;
  const type = String(input.type ?? '');
  if (!PROXY_TYPES.includes(type)) throw new Error('不支持的代理协议');

  let host = String(input.host ?? '').trim().replace(/^\[(.*)\]$/, '$1').toLowerCase();
  if (!host) throw new Error('请输入服务器地址');
  if (!net.isIPv6(host) && !/^[a-z0-9_]([a-z0-9_.-]*[a-z0-9_])?\.?$/.test(host)) {
    throw new Error('服务器地址格式不正确，只需填写域名或 IP');
  }
  host = host.replace(/\.$/, '');

  const port = Number(input.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口需在 1–65535 之间');

  const username = String(input.username ?? '').trim();
  const password = input.password === undefined || input.password === null ? undefined : String(input.password);
  if (password && !username) throw new Error('填写密码时需要同时填写用户名');
  if (type === 'socks5' && (Buffer.byteLength(username) > 255 || Buffer.byteLength(password ?? '') > 255)) {
    throw new Error('SOCKS5 的用户名和密码不能超过 255 字节');
  }
  return { type, host, port, username, password };
}

export async function encryptPassword(password: string): Promise<string> {
  if (!password) return '';
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('系统加密不可用，无法保存代理密码');
  return (await safeStorage.encryptStringAsync(password)).toString('base64');
}

export async function decryptPassword(encrypted: string): Promise<string> {
  if (!encrypted) return '';
  try {
    const { result } = await safeStorage.decryptStringAsync(Buffer.from(encrypted, 'base64'));
    return result;
  } catch {
    // 解密失败时仍走代理，避免回落到直连
    return '';
  }
}

// ---------- SOCKS5 认证转发 ----------
// Chromium 不支持 SOCKS5 用户名密码认证，这里在本机回环地址起一个转发，由它完成上游认证。

interface Reader {
  read: (size: number) => Promise<Buffer>;
  release: () => Buffer;
}

function createReader(socket: net.Socket): Reader {
  let buffer = Buffer.alloc(0);
  let waiter: { size: number; resolve: (b: Buffer) => void; reject: (e: Error) => void } | null = null;
  let failure: Error | null = null;
  const flush = () => {
    if (!waiter) return;
    if (buffer.length >= waiter.size) {
      const { size, resolve } = waiter;
      waiter = null;
      const out = buffer.subarray(0, size);
      buffer = buffer.subarray(size);
      resolve(out);
    } else if (failure) {
      waiter.reject(failure);
      waiter = null;
    }
  };
  const onData = (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    flush();
  };
  const onEnd = () => {
    failure = new Error('closed');
    flush();
  };
  socket.on('data', onData);
  socket.on('close', onEnd);
  socket.on('end', onEnd);
  return {
    read: (size) =>
      new Promise((resolve, reject) => {
        waiter = { size, resolve, reject };
        flush();
      }),
    release: () => {
      socket.pause();
      socket.off('data', onData);
      socket.off('close', onEnd);
      socket.off('end', onEnd);
      return buffer;
    },
  };
}

async function readSocksAddress(reader: Reader): Promise<Buffer> {
  const head = await reader.read(4);
  let addr: Buffer;
  if (head[3] === 1) addr = await reader.read(4);
  else if (head[3] === 4) addr = await reader.read(16);
  else if (head[3] === 3) {
    const len = await reader.read(1);
    addr = Buffer.concat([len, await reader.read(len[0])]);
  } else throw new Error('bad address');
  return Buffer.concat([head, addr, await reader.read(2)]);
}

const lenPrefixed = (text: string) => {
  const buf = Buffer.from(text);
  return Buffer.concat([Buffer.from([buf.length]), buf]);
};

function startSocksRelay(proxy: NormalizedProxy): Promise<SocksRelay> {
  const sockets = new Set<net.Socket>();
  const track = (s: net.Socket) => {
    sockets.add(s);
    s.on('error', () => s.destroy());
    s.on('close', () => sockets.delete(s));
  };

  const server = net.createServer(async (client) => {
    track(client);
    let upstream: net.Socket | null = null;
    client.on('close', () => upstream?.destroy());
    client.setTimeout(30000, () => client.destroy());
    try {
      const down = createReader(client);
      const [, n] = await down.read(2);
      await down.read(n);
      client.write(Buffer.from([5, 0]));
      const request = await readSocksAddress(down);

      upstream = net.connect({ host: proxy.host, port: proxy.port });
      track(upstream);
      upstream.on('close', () => client.destroy());
      const up = createReader(upstream);
      upstream.write(Buffer.from([5, 2, 0, 2]));
      const [ver, method] = await up.read(2);
      if (ver !== 5 || (method !== 0 && method !== 2)) throw new Error('auth');
      if (method === 2) {
        upstream.write(Buffer.concat([Buffer.from([1]), lenPrefixed(proxy.username), lenPrefixed(proxy.password ?? '')]));
        const [, status] = await up.read(2);
        if (status !== 0) throw new Error('auth');
      }
      upstream.write(request);
      const reply = await readSocksAddress(up);
      client.write(reply);
      if (reply[1] !== 0) return client.end();

      const fromClient = down.release();
      const fromUpstream = up.release();
      client.setTimeout(0);
      if (fromClient.length) upstream.write(fromClient);
      if (fromUpstream.length) client.write(fromUpstream);
      client.pipe(upstream);
      upstream.pipe(client);
    } catch {
      client.destroy();
      upstream?.destroy();
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        port: typeof address === 'object' && address ? address.port : 0,
        close: () => {
          server.close();
          for (const s of sockets) s.destroy();
        },
      });
    });
  });
}

// ---------- 会话代理 ----------

const active = new Map<Session, { proxy: NormalizedProxy; relay: SocksRelay | null }>();

const formatHost = (host: string) => (net.isIPv6(host) ? `[${host}]` : host);

async function configure(ses: Session, proxy: NormalizedProxy | null) {
  const previous = active.get(ses);
  if (!proxy) {
    active.delete(ses);
    await ses.setProxy({ mode: 'system' });
  } else {
    let relay: SocksRelay | null = null;
    let rules = `${proxy.type}://${formatHost(proxy.host)}:${proxy.port}`;
    if (proxy.type === 'socks5' && proxy.username) {
      relay = await startSocksRelay(proxy);
      rules = `socks5://127.0.0.1:${relay.port}`;
    }
    active.set(ses, { proxy, relay });
    // <-loopback> 让本机地址也经过代理，不绕过
    await ses.setProxy({ mode: 'fixed_servers', proxyRules: rules, proxyBypassRules: '<-loopback>' });
  }
  previous?.relay?.close();
  await ses.clearAuthCache();
  await ses.closeAllConnections();
}

export const hasProxy = (ses: Session) => active.has(ses);

export async function applyProxy(partition: string, proxy: NormalizedProxy | null) {
  const ses = session.fromPartition(partition);
  if (!proxy && !active.has(ses)) return;
  await configure(ses, proxy);
}

export function proxyCredentials(ses: Session, authInfo: ProxyAuthInfo): { username: string; password: string } | null {
  const entry = active.get(ses);
  if (!entry || !authInfo.isProxy || entry.relay || !entry.proxy.username) return null;
  const { host, port, username, password } = entry.proxy;
  if (authInfo.port !== port || authInfo.host.replace(/^\[(.*)\]$/, '$1').toLowerCase() !== host) return null;
  return { username, password: password ?? '' };
}

// ---------- 连通性测试 ----------

const ERROR_TEXT: [RegExp, string][] = [
  [/PROXY_CONNECTION_FAILED|CONNECTION_REFUSED/, '无法连接到代理服务器'],
  [/NAME_NOT_RESOLVED/, '无法解析服务器地址'],
  [/TIMED_OUT/, '连接超时'],
  [/AUTH|407/, '代理认证失败，请检查用户名和密码'],
  [/TUNNEL_CONNECTION_FAILED/, '代理拒绝了连接'],
  [/SOCKS/, 'SOCKS5 连接失败，请检查地址、端口和账号密码'],
  [/CERT|SSL/, '安全连接失败，请确认协议是否选对'],
  [/EMPTY_RESPONSE|CONNECTION_RESET|CONNECTION_CLOSED|INVALID/, '连接被中断，请确认协议是否选对'],
];

const describeError = (message: string) =>
  ERROR_TEXT.find(([re]) => re.test(message))?.[1] ?? `连接失败（${message}）`;

export interface TestResult {
  ok: boolean;
  ms?: number;
  error?: string;
}

let testQueue: Promise<unknown> = Promise.resolve();

export function testProxy(proxy: NormalizedProxy, url: string): Promise<TestResult> {
  const run = testQueue.then(() => runTest(proxy, url));
  testQueue = run.catch(() => {});
  return run;
}

async function runTest(proxy: NormalizedProxy, url: string): Promise<TestResult> {
  const ses = session.fromPartition('chathub-proxy-test', { cache: false });
  await configure(ses, proxy);
  try {
    return await new Promise((resolve) => {
      const start = Date.now();
      let authTried = false;
      let done = false;
      const request = electronNet.request({ url, session: ses, redirect: 'manual', cache: 'no-store' });
      const finish = (result: TestResult) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        request.abort();
        resolve(result);
      };
      const ok = () => finish({ ok: true, ms: Date.now() - start });
      const fail = (error: string) => finish({ ok: false, error });
      const timer = setTimeout(() => fail('连接超时'), TEST_TIMEOUT);

      request.on('login', (authInfo, callback) => {
        const creds = proxyCredentials(ses, authInfo);
        if (!creds || authTried) {
          callback();
          fail(describeError('AUTH'));
          return;
        }
        authTried = true;
        callback(creds.username, creds.password);
      });
      request.on('redirect', ok);
      request.on('response', (res) => {
        if (res.statusCode === 407) fail(describeError('407'));
        else if (res.statusCode >= 500) fail(`代理或目标站点返回错误（${res.statusCode}）`);
        else ok();
      });
      request.on('error', (err) => fail(describeError(err.message)));
      request.end();
    });
  } finally {
    await configure(ses, null);
  }
}
