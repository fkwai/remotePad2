import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {goBootstrap} from '../apps/server/src/ssh-worker.ts';
import {tempRoot} from './temp.ts';

test('warm Go probe finishes with stdin still open; missing binary requests upload',async()=>{
  const home=await mkdtemp(path.join(tempRoot,'rp2-reuse-'));
  const revision=randomBytes(10).toString('hex');
  const socketdir=`/tmp/rp2-${process.getuid!()}-dev-${revision}`;
  const bin=path.join(home,'bin');
  try{
    await mkdir(bin);
    await writeFile(path.join(bin,'uname'),'#!/bin/sh\ncase "$1" in -s) echo Linux;; -m) echo x86_64;; esac\n',{mode:0o700});
    await writeFile(path.join(bin,'stat'),`#!/bin/sh\necho ${process.getuid!()}\n`,{mode:0o700});
    const probe=()=>new Promise<{code:number|null;output:string}>((resolve,reject)=>{
      const child=spawn('/bin/sh',['-c','set -eu\n'+goBootstrap('absent-archive.tar.gz','dev',revision,true)],{env:{...process.env,HOME:home,CODEX_HOME:path.join(home,'.codex'),PATH:bin+path.delimiter+process.env.PATH}});
      let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
      const timer=setTimeout(()=>{child.kill();reject(new Error('Probe blocked draining stdin instead of reusing the worker.'));},3000);
      child.on('error',reject);child.on('close',code=>{clearTimeout(timer);resolve({code,output});});
      // Deliberately leave stdin open: a probe must never read an archive.
    });
    assert.equal((await probe()).code,42);
    const install=path.join(home,'.remotepad2/backend/dev',revision);await mkdir(install,{recursive:true});
    await writeFile(path.join(install,'worker'),'#!/bin/sh\nexit 0\n',{mode:0o700});
    const warm=await probe();assert.equal(warm.code,0,warm.output);
    assert.match(warm.output,/Reusing installed Go worker/);
    assert.match(warm.output,new RegExp('REMOTEPAD2_REVISION='+revision));
    assert.doesNotMatch(warm.output,/Starting Go worker/);
  }finally{await rm(home,{recursive:true,force:true});await rm(socketdir,{recursive:true,force:true});}
});
