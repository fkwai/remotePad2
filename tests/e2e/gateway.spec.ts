import {test,expect} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const root=process.env.E2E_WORK_ROOT || path.join(os.homedir(),'work/tmp/remotepad2-e2e');
const fixtures=path.join(root,'gateway-fixtures');
test.beforeAll(async()=>{
 await mkdir(fixtures,{recursive:true});
 await writeFile(path.join(fixtures,'README.md'),'# Gateway preview\n\n![pixel](pixel.png)\n');
 await writeFile(path.join(fixtures,'pixel.png'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64'));
});
test('prefixed assets, local controls, files, opaque previews and terminal stay in one lane',async({page})=>{
 await page.goto('/dev/?w=gateway-test');
 await expect(page.locator('.xterm')).toBeVisible();
 await page.getByRole('button',{name:'Go to path',exact:true}).click();
 await page.getByRole('textbox',{name:'Directory',exact:true}).fill(fixtures);
 await page.getByRole('textbox',{name:'Directory',exact:true}).press('Enter');
 await expect(page.getByRole('textbox',{name:'Explorer directory'})).toHaveValue(fixtures);
 await page.locator('.tree-row').filter({has:page.locator('.tree-name',{hasText:/^README.md$/})}).locator('.tree-name').click();
 const frame=page.frameLocator('#editor-content iframe');
 await expect(frame.getByRole('heading')).toHaveText('Gateway preview');
 await expect(frame.locator('img')).toHaveJSProperty('naturalWidth',1);
 await page.getByRole('searchbox',{name:'Search files'}).fill('README.md');
 await expect(page.locator('.file-search-hit')).toContainText('README.md');
 await page.locator('.xterm-helper-textarea').focus();
 await page.keyboard.type("printf 'gateway-%s\\n' 'terminal-ok'");await page.keyboard.press('Enter');
 await expect(page.locator('.xterm-screen')).toContainText('gateway-terminal-ok');
 await page.locator('#host > button').click();
 await expect(page.locator('#host .popover h3').first()).toBeVisible();
});
test('version Switch preserves window and shell processes across branch instances',async({page,request})=>{
 await page.goto('/dev/?w=lane-switch');
 await expect(page.locator('.xterm')).toBeVisible();
 const devSession=await page.evaluate(()=>localStorage.getItem('rp2.window.lane-switch.session.dev'));
 const devPid=(await(await request.get('/dev/api/health')).json()).pid;
 const mainPid=(await(await request.get('/main/api/health')).json()).pid;
 expect(devPid).not.toBe(mainPid);
 await request.put('/dev/api/windows/remote-session',{data:{ssh:'cloudKuai',name:'Cloud work',state:{}}});
 await page.getByRole('button',{name:'RemotePad2',exact:true}).click();
 await expect(page.locator('#version .workspace-row').filter({hasText:'Cloud work'})).toContainText('cloudKuai');
 await expect(page.locator('#version .version-branch-row')).toHaveCount(0);
 await expect(page.locator('#version .version-info')).toHaveCount(0);
 await expect(page.locator('#version .popover')).toContainText('Sessions');
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Switch version',exact:true}).click();
 await expect(page.locator('#channel > button')).toHaveText('dev');
 await expect(page.locator('#channel .version-branch-row')).toHaveCount(3);
 await page.screenshot({path:path.join(root,'version-menu.png')});
 const row=page.locator('.version-branch-row').filter({has:page.locator('span',{hasText:/^main$/})});
 await row.getByRole('button',{name:'Switch',exact:true}).click();
 await expect(page).toHaveURL(/\/main\/\?w=lane-switch/);
 await expect(page.locator('.xterm')).toBeVisible();
 const sessions=(await(await request.get('/dev/api/sessions')).json()).sessions;
 expect(sessions.find((session:any)=>session.id===devSession)?.alive).toBe(true);
 await page.goto('/dev/?w=lane-switch');
 await expect(page.locator('.xterm')).toBeVisible();
 expect(await page.evaluate(()=>localStorage.getItem('rp2.window.lane-switch.session.dev'))).toBe(devSession);
});


test('SSH from a remote workspace executes in a local terminal and opens the same lane',async({page,context,request})=>{
 let complete=false;
 const terminal={...(await(await request.post('/dev/api/sessions')).json()),kind:'ssh-connect',name:'SSH · test-cloud',sshTarget:'test-cloud'};
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await context.route('**/dev/api/ssh/hosts',route=>route.fulfill({json:{local:{hostname:'local-test',user:'test',platform:'test',arch:'test',homedir:fixtures},hosts:['test-cloud'],connected:[]}}));
 await context.route('**/dev/api/ssh/test-cloud/status*',route=>route.fulfill({json:{connected:complete,phase:complete?'Connected':'SSH login',terminal}}));
 await context.route('**/dev/api/ssh/connect',route=>route.fulfill({json:{connected:false,terminal}}));
 await context.route(/\/dev\/api\/ssh\/(?:test-cloud|initial-cloud)\/proxy\//,async route=>{
   const url=new URL(route.request().url());const response=await route.fetch({url:url.origin+'/dev/api/'+url.pathname.split('/proxy/')[1]+url.search});await route.fulfill({response});
 });
 await context.route('**/dev/api/ssh/initial-cloud/status',route=>route.fulfill({json:{connected:true}}));
 await page.goto('/dev/?w=remote-new-tab&ssh=initial-cloud');await expect(page.locator('.xterm')).toBeVisible();
 const original=page.url();const shell=await page.evaluate(()=>localStorage.getItem('rp2.initial-cloud.window.remote-new-tab.session.dev'));
 await page.locator('#host > button').click();await page.locator('#host summary').click();await page.getByRole('button',{name:'test-cloud',exact:true}).click();
 await expect(page.locator('#terminal-tabs .tab.active')).toContainText('SSH · test-cloud');expect(context.pages()).toHaveLength(1);
 await page.keyboard.press('Escape');const body=page.locator('.terminal-body:not([hidden])');
 await body.locator('.xterm-helper-textarea').focus();await page.keyboard.type("printf 'local-connection-%s\\n' terminal");await page.keyboard.press('Enter');
 await expect(body.locator('.xterm-screen')).toContainText('local-connection-terminal');
 const next=context.waitForEvent('page');complete=true;const remote=await next;
 await expect(remote).toHaveURL(/\/dev\/\?w=remote-new-tab&ssh=test-cloud/);await expect(remote.locator('#host > button')).toHaveText('test-cloud');
 expect(page.url()).toBe(original);
 await expect(page.locator('#host > button')).toHaveText('initial-cloud');
 await page.locator('#terminal-tabs .tab.active').getByRole('button',{name:'Close tab and end session',exact:true}).click();
  await expect(page.locator('#terminal-tabs .tab').filter({hasText:'SSH · test-cloud'})).toHaveCount(0);
 await expect(page.locator('.terminal-body:not([hidden]) .xterm')).toBeVisible();
 expect(await page.evaluate(()=>localStorage.getItem('rp2.initial-cloud.window.remote-new-tab.session.dev'))).toBe(shell);expect(errors).toEqual([]);
 expect((await(await request.get('/dev/api/sessions')).json()).sessions.some((s:any)=>s.id===terminal.id)).toBe(false);
});

test('remote reload and current-window refresh reconnect in place and preserve shell and dirty buffers',async({page,context,request})=>{
 const target='recover-cloud',id='recovery-window',file=path.join(fixtures,'restore.txt');
 await writeFile(file,'print("restored")\n');
 const shell=await(await request.post('/dev/api/sessions')).json();
 const setup={...(await(await request.post('/dev/api/sessions')).json()),kind:'ssh-connect',sshTarget:target,name:'SSH · '+target};
 await request.put('/dev/api/windows/'+id,{data:{ssh:target,name:'Recovery workspace',state:{directory:fixtures,'editor-tabs':JSON.stringify([{file}]),'active-file':file,'session.dev':shell.id}}});
 let connected=false,connects=0,completeAt=0,earlyRequests=0,createdShells=0;
 await page.route('**/dev/api/ssh/hosts',route=>route.fulfill({json:{local:{hostname:'local-test',user:'test',platform:'test',arch:'test',homedir:fixtures},hosts:[],connected:connected?[target]:[]}}));
 await page.route('**/dev/api/ssh/'+target+'/status',route=>{
  if(completeAt&&Date.now()>=completeAt){connected=true;completeAt=0;}
  return route.fulfill({json:{connected,phase:connected?'Connected':completeAt?'SSH login':'Disconnected',terminal:setup}});
 });
 await page.route('**/dev/api/ssh/connect',route=>{connects++;completeAt=Date.now()+700;return route.fulfill({json:{connected:false,terminal:setup}});});
 await page.route('**/dev/api/ssh/disconnect',route=>{connected=false;return route.fulfill({json:{connected:false}});});
 await page.route('**/dev/api/ssh/'+target+'/proxy/**',async route=>{
  if(!connected){earlyRequests++;return route.fulfill({status:503,json:{error:'SSH disconnected'}});}
  const url=new URL(route.request().url());const suffix=url.pathname.split('/proxy/')[1];
  if(suffix==='sessions'&&route.request().method()==='POST')createdShells++;
  const response=await route.fetch({url:url.origin+'/dev/api/'+suffix+url.search});await route.fulfill({response});
 });
 await page.routeWebSocket('**/dev/ws/ssh/'+target+'/terminal/**',ws=>{ws.send(JSON.stringify({type:'ready',session:shell,replay:'restored shell\r\n'}));});
 const url='/dev/?w='+id+'&ssh='+target;
 await page.goto(url);
 await expect(page.getByRole('textbox',{name:'File content'})).toHaveValue('print("restored")\n');
 await expect(page.locator('#terminal-tabs .tab.active')).toContainText(shell.id.slice(0,6));
 expect(connects).toBe(1);expect(earlyRequests).toBe(0);expect(createdShells).toBe(0);
 await page.getByRole('textbox',{name:'File content'}).fill('print("unsaved")\n');
 connected=false;
 await page.getByRole('button',{name:'RemotePad2',exact:true}).click();
 await page.locator('.workspace-row.current').getByRole('button').first().click();
 // A second recovery click joins the same in-flight handshake.
 await page.getByRole('button',{name:'RemotePad2',exact:true}).click();
 await page.getByRole('button',{name:'Refresh workspace',exact:true}).click();
 await expect(page.locator('#terminal-tabs .tab.active')).toContainText(shell.id.slice(0,6));
 await expect.poll(()=>connected).toBe(true);
 await expect(page.locator('#sessions-index .error')).toBeEmpty();
 expect(connects).toBe(2);expect(context.pages()).toHaveLength(1);await expect(page).toHaveURL(new RegExp('w='+id+'&ssh='+target));
 await expect(page.getByRole('textbox',{name:'File content'})).toHaveValue('print("unsaved")\n');
 // Explicit Disconnect stays disconnected until another deliberate recovery.
 await page.locator('#host > button').click();
 await page.getByRole('button',{name:'Disconnect',exact:true}).click();
 await expect(page.locator('.connection-progress')).toContainText('Disconnected');await page.keyboard.press('Escape');
 await expect(page.locator('#status')).toContainText('SSH disconnected',{timeout:6000});expect(connects).toBe(2);
 await page.getByRole('button',{name:'Refresh tree',exact:true}).click();
 await expect.poll(()=>connected).toBe(true);
 await expect(page.locator('#sessions-index .error')).toBeEmpty();expect(connects).toBe(3);
 await page.getByRole('textbox',{name:'File content'}).fill('print("restored")\n');
 connected=false;await page.reload();
 await expect(page.getByRole('textbox',{name:'File content'})).toHaveValue('print("restored")\n');
 await expect(page.locator('#terminal-tabs .tab.active')).toContainText(shell.id.slice(0,6));
 expect(connects).toBe(4);expect(createdShells).toBe(0);expect(context.pages()).toHaveLength(1);
 // Reloading a healthy transport restores its original setup PTY as a background tab.
 await page.reload();await expect(page.getByRole('textbox',{name:'File content'})).toHaveValue('print("restored")\n');
 await expect(page.locator('#terminal-tabs .tab').filter({hasText:'SSH · '+target})).toHaveCount(1);
 await expect(page.locator('#terminal-tabs .tab.active')).toContainText(shell.id.slice(0,6));expect(connects).toBe(4);
 await page.locator('#host > button').click();await page.getByRole('button',{name:'Show SSH terminal',exact:true}).click();
 await expect(page.locator('#terminal-tabs .tab.active')).toContainText('SSH · '+target);
 const setupView=page.locator('.terminal-body:not([hidden])');await setupView.locator('.xterm-helper-textarea').focus();
 await page.keyboard.type("printf 'setup-%s\\n' original-pty");await page.keyboard.press('Enter');
 await expect(setupView.locator('.xterm-screen')).toContainText('setup-original-pty');
 // The selected remote shell remains saved, and the same setup terminal replays its output.
 await page.reload();await expect(page.locator('#terminal-tabs .tab.active')).toContainText(shell.id.slice(0,6));
 await page.locator('#host > button').click();await page.getByRole('button',{name:'Show SSH terminal',exact:true}).click();
 await expect(page.locator('.terminal-body:not([hidden]) .xterm-screen')).toContainText('setup-original-pty');expect(connects).toBe(4);

 expect((await(await request.get('/dev/api/sessions')).json()).sessions.find((s:any)=>s.id===shell.id)?.alive).toBe(true);
});

test('failed boot reconnect retains saved file tabs and can retry from the same window',async({page,request})=>{
 const target='retry-cloud',id='retry-window',file=path.join(fixtures,'retry.R');
 await writeFile(file,'x <- 42\n');const shell=await(await request.post('/dev/api/sessions')).json();
 await request.put('/dev/api/windows/'+id,{data:{ssh:target,name:'Retry workspace',state:{directory:fixtures,'editor-tabs':JSON.stringify([{file}]),'active-file':file,'session.dev':shell.id}}});
 let fail=true,connected=false,connects=0;
 await page.route('**/dev/api/ssh/'+target+'/status',route=>route.fulfill({json:{connected,phase:connected?'Connected':'Disconnected'}}));
 await page.route('**/dev/api/ssh/connect',route=>{connects++;if(fail)return route.fulfill({status:502,json:{error:'Test reconnect failed'}});connected=true;return route.fulfill({json:{connected:true}});});
 await page.route('**/dev/api/ssh/'+target+'/proxy/**',async route=>{
  expect(connected).toBe(true);const url=new URL(route.request().url());const response=await route.fetch({url:url.origin+'/dev/api/'+url.pathname.split('/proxy/')[1]+url.search});await route.fulfill({response});
 });
 await page.goto('/dev/?w='+id+'&ssh='+target);
 await expect(page.locator('#status')).toContainText('Test reconnect failed');
 expect(await page.evaluate(()=>localStorage.getItem('rp2.retry-cloud.window.retry-window.editor-tabs'))).toBe(JSON.stringify([{file}]));
 fail=false;await page.getByRole('button',{name:'RemotePad2',exact:true}).click();await page.getByRole('button',{name:'Refresh workspace',exact:true}).click();
 await expect(page.locator('.editor-body:not([hidden]) .code-view')).toContainText('x <- 42');
 await page.locator('.editor-body:not([hidden])').getByRole('button',{name:'Show source'}).click();
 await expect(page.getByRole('textbox',{name:'File content'})).toHaveValue('x <- 42\n');
 await expect(page.locator('#terminal-tabs .tab.active')).toContainText(shell.id.slice(0,6));expect(connects).toBe(2);
 await expect(page.locator('#sessions-index .error')).toBeEmpty();
});
