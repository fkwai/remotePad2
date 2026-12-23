import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const archiveName = 'worker-binaries.tar.gz';
const maxArchiveSize = 24 * 1024 * 1024;

function validRelease(release: any): release is { tag: string; sourceTree: string; sha256: string } {
  return Boolean(
    release &&
    (/^(?:v[0-9]+\.[0-9]+\.[0-9]+|worker-[a-f0-9]{40})$/.test(release.tag)) &&
    /^[a-f0-9]{40}$/.test(release.sourceTree) &&
    /^[a-f0-9]{64}$/.test(release.sha256)
  );
}

export async function workerRelease(root:string) {
  if (process.env.REMOTEPAD2_CHANNEL === 'dev') {
    try {
      const bundle = JSON.parse(await readFile(path.join(root, 'release.json'), 'utf8'));
      if (validRelease(bundle?.worker)) return bundle.worker;
    } catch { /* Fall back to pinned stable release. */ }
  }
  const release=JSON.parse(await readFile(path.join(root,'worker-release.json'),'utf8'));
  if(!release || !/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(release.tag) || !/^[a-f0-9]{40}$/.test(release.sourceTree) || !/^[a-f0-9]{64}$/.test(release.sha256))throw new Error('Invalid stable worker release.');
  return release as {tag:string;sourceTree:string;sha256:string};
}

export async function goWorkerArchive(root: string, staging: string) {
  if (process.env.REMOTEPAD2_REMOTE_WORKER === 'node') return;
  const override = process.env.REMOTEPAD2_WORKER_ARCHIVE;
  let data: Buffer;
  if (override) {
    data = await readFile(override);
  } else {
    const release=await workerRelease(root);
    // Cache by source tree so promotion reuses exactly the previously verified bytes.
    const cache = path.join(os.homedir(), '.remotepad2', 'worker-downloads', release.sourceTree);
    const verify=(bytes:Buffer)=>{
      if(createHash('sha256').update(bytes).digest('hex')!==release.sha256)throw new Error('Stable worker archive checksum mismatch.');
      return bytes;
    };
    const archive = path.join(cache, archiveName);
    data = await readFile(archive).catch(async (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      const response = await fetch(
        'https://github.com/fkwai/remotePad2/releases/download/' + release.tag + '/' + archiveName,
        {signal: AbortSignal.timeout(15000)},
      );
      if (!response.ok || !response.body) throw new Error('Worker release download returned HTTP ' + response.status + '.');
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > maxArchiveSize) throw new Error('Worker archive exceeds 24 MB.');
        chunks.push(chunk);
      }
      const downloaded = verify(Buffer.concat(chunks));
      await mkdir(cache, {recursive: true, mode: 0o700});
      const temporary = archive + '.' + randomUUID();
      try {
        await writeFile(temporary, downloaded, {flag: 'wx', mode: 0o600});
        await rename(temporary, archive);
      } finally {
        await rm(temporary, {force: true});
      }
      return downloaded;
    });
    verify(data);
  }
  if (data.length === 0 || data.length > maxArchiveSize) throw new Error('Invalid worker archive size.');
  await writeFile(path.join(staging, archiveName), data, {mode: 0o600});
  return {
    name: archiveName,
    revision: createHash('sha256').update(data).digest('hex').slice(0, 20),
  };
}

export function goBootstrap(archive: string, channel: string, revision: string, reuseOnly = false) {
  return `
    worker_arch=
    case "$(uname -s):$(uname -m)" in
      Linux:x86_64) worker_arch=amd64 ;;
      Linux:aarch64|Linux:arm64) worker_arch=arm64 ;;
    esac
    if [ -n "$worker_arch" ] && ! test -S "\${CODEX_HOME:-$HOME/.codex}/ipc/ipc.sock"; then
      echo 'REMOTEPAD2_PHASE=${reuseOnly ? 'Checking installed Go worker' : 'Preparing Go worker'}' >&2
      install="$HOME/.remotepad2/backend/${channel}/${revision}"
      binary="$install/worker"
      if ! test -x "$binary"; then
        ${reuseOnly ? 'exit 42' : ''}
        mkdir -p "$install"
        stage=$(mktemp "$install/.worker.XXXXXXXX")
        trap 'rm -f "$stage"' EXIT
        tar -xOf - ${archive} | tar -xzOf - "worker-linux-$worker_arch" > "$stage"
        test -s "$stage"
        chmod 700 "$stage"
        mv -f "$stage" "$binary"
      else
        ${reuseOnly ? "echo 'REMOTEPAD2_PHASE=Reusing installed Go worker' >&2" : 'cat >/dev/null'}
      fi
      socketdir="/tmp/rp2-$(id -u)-${channel}-${revision}"
      mkdir -m 700 "$socketdir" 2>/dev/null || test -d "$socketdir"
      test ! -L "$socketdir" && test "$(stat -c %u "$socketdir")" = "$(id -u)" || exit 1
      chmod 700 "$socketdir"
      export REMOTEPAD2_WORKER_SOCKET="$socketdir/api.sock"
      export REMOTEPAD2_CHANNEL=${channel}
      if ! "$binary" -check; then
        echo 'REMOTEPAD2_PHASE=Starting Go worker' >&2
        nohup "$binary" >"$socketdir/backend.log" 2>&1 </dev/null &
        worker_ready=
        for attempt in 1 2 3 4 5 6 7 8 9 10; do
          if "$binary" -check 2>/dev/null; then worker_ready=1; break; fi
          sleep 1
        done
        if [ -z "$worker_ready" ]; then
          cat "$socketdir/backend.log" >&2
          exit 1
        fi
      fi
      printf '\\nREMOTEPAD2_UID=%s\\nREMOTEPAD2_REVISION=%s\\n' "$(id -u)" ${revision}
      exit 0
    fi
    ${reuseOnly ? 'exit 42' : "echo 'REMOTEPAD2_PHASE=Using Node worker on this target' >&2"}
`;
}
