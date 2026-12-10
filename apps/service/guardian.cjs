// The inherited IPC pipe closes even when the coordinator crashes.
const {spawn}=require('node:child_process');
let child, timer, pending=false;
function stop(){
  pending=true;
  if(!child||!child.pid)return;
  try{process.kill(-child.pid,'SIGTERM')}catch{}
  timer??=setTimeout(()=>{try{process.kill(-child.pid,'SIGKILL')}catch{}},3000);
}
process.on('disconnect',stop);process.on('SIGTERM',stop);
process.once('message',({file,args,env,cwd})=>{
 if(pending)return process.exit(1);
 child=spawn(file,args,{cwd,env,detached:true,stdio:['pipe','pipe','pipe']});
 child.stdout.pipe(process.stdout);child.stderr.pipe(process.stderr);process.stdin.pipe(child.stdin);
 child.stdin.on('error',()=>{});
 child.on('spawn',()=>{if(process.connected)process.send({pid:child.pid})});
 child.on('error',err=>{console.error(err.message);process.exit(1)});
 child.on('close',code=>{clearTimeout(timer);process.exit(code??1)});
});
