import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {goWorkerArchive,workerRelease} from '../apps/server/src/ssh-worker.ts';
import {tempRoot} from './temp.ts';

test('default worker follows the stable pin without git and verifies downloaded/cached bytes',async()=>{
  const root=await mkdtemp(path.join(tempRoot,'rp2-release-'));
  const before={home:process.env.HOME,mode:process.env.REMOTEPAD2_REMOTE_WORKER,archive:process.env.REMOTEPAD2_WORKER_ARCHIVE,channel:process.env.REMOTEPAD2_CHANNEL,fetch:globalThis.fetch};
  const bytes=Buffer.from('verified-worker-archive');
  const pin={tag:'v0.1.0',sourceTree:'a'.repeat(40),sha256:createHash('sha256').update(bytes).digest('hex')};
  try{
    process.env.HOME=root;delete process.env.REMOTEPAD2_REMOTE_WORKER;delete process.env.REMOTEPAD2_WORKER_ARCHIVE;delete process.env.REMOTEPAD2_CHANNEL;
    await writeFile(path.join(root,'worker-release.json'),JSON.stringify(pin));
    globalThis.fetch=async(input)=>{assert.equal(String(input),'https://github.com/fkwai/remotePad2/releases/download/v0.1.0/worker-binaries.tar.gz');return new Response(bytes);};
    const first=await goWorkerArchive(root,root);assert.equal(first?.revision,pin.sha256.slice(0,20));
    globalThis.fetch=async()=>{throw new Error('Cached stable worker must not access the network.');};
    assert.deepEqual(await goWorkerArchive(root,root),first);
    const cache=path.join(root,'.remotepad2/worker-downloads',pin.sourceTree,'worker-binaries.tar.gz');
    await writeFile(cache,'corrupt');await assert.rejects(goWorkerArchive(root,root),/checksum mismatch/);
    await writeFile(path.join(root,'worker-release.json'),JSON.stringify({...pin,tag:'../dev'}));await assert.rejects(workerRelease(root),/Invalid stable/);
    // An explicit development archive intentionally bypasses the stable pin.
    process.env.REMOTEPAD2_WORKER_ARCHIVE=path.join(root,'development.tar.gz');await writeFile(process.env.REMOTEPAD2_WORKER_ARCHIVE,bytes);
    assert.equal((await goWorkerArchive(root,root))?.revision,first?.revision);
    process.env.REMOTEPAD2_REMOTE_WORKER='node';assert.equal(await goWorkerArchive(root,root),undefined);
  }finally{
    globalThis.fetch=before.fetch;
    for(const [key,value] of [['HOME',before.home],['REMOTEPAD2_REMOTE_WORKER',before.mode],['REMOTEPAD2_WORKER_ARCHIVE',before.archive],['REMOTEPAD2_CHANNEL',before.channel]]){if(value===undefined)delete process.env[key!];else process.env[key!]=value;}
    await rm(root,{recursive:true,force:true});
  }
});

test('dev standalone release.json worker metadata overrides pinned worker-release.json on dev channel only',async()=>{
  const root=await mkdtemp(path.join(tempRoot,'rp2-dev-worker-'));
  const beforeChannel=process.env.REMOTEPAD2_CHANNEL;
  const stablePin={tag:'v0.1.0',sourceTree:'a'.repeat(40),sha256:'1'.repeat(64)};
  const devTree='b'.repeat(40);
  const devWorker={tag:`worker-${devTree}`,sourceTree:devTree,sha256:'2'.repeat(64)};
  try{
    await writeFile(path.join(root,'worker-release.json'),JSON.stringify(stablePin));
    await writeFile(path.join(root,'release.json'),JSON.stringify({version:'0.1.0',channel:'dev',commit:'abc1234',worker:devWorker}));
    process.env.REMOTEPAD2_CHANNEL='main';
    assert.deepEqual(await workerRelease(root),stablePin);
    process.env.REMOTEPAD2_CHANNEL='dev';
    assert.deepEqual(await workerRelease(root),devWorker);
  }finally{
    if(beforeChannel===undefined)delete process.env.REMOTEPAD2_CHANNEL;
    else process.env.REMOTEPAD2_CHANNEL=beforeChannel;
    await rm(root,{recursive:true,force:true});
  }
});
