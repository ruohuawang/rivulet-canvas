import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
const dir = process.env.RCP_DSH_PROBE_DIR;
if (!dir) throw new Error('RCP_DSH_PROBE_DIR required');
const server=createServer(async(req,res)=>{
 let text=''; for await(const chunk of req) text+=chunk;
 let body; try {body=JSON.parse(text);} catch {res.writeHead(400);res.end();return;}
 const messages=body.messages??[];
 const lastUser=messages.findLastIndex(m=>m.role==='user' && /RCP_(PROBE|CANVAS|GHOST)/.test(JSON.stringify(m.content)) || m.role==='user' && JSON.stringify(m.content).includes('Context envelope:'));
 const user=JSON.stringify(messages[lastUser]?.content??'');
 const after=messages.slice(lastUser+1);
 const tools=(body.tools??[]).map(t=>t.function?.name);

 let name, args, contextReply;
 const rawContent=messages[lastUser]?.content;
 const rawText=typeof rawContent==='string'?rawContent:Array.isArray(rawContent)?rawContent.map(x=>x.text??'').join('\n'):'';
 const contextMatch=rawText.match(/Context envelope: (\{[^\n]+\})/);
 if(contextMatch) {
   const envelope=JSON.parse(contextMatch[1]);
   contextReply='beta1='+envelope.computedResults?.beta1+'; spread='+envelope.computedResults?.spread;
 }

 if (!after.some(m=>m.role==='tool')) {
  if(user.includes('RCP_PROBE')) {name='canvas_host_probe';args={};}
  else if(user.includes('RCP_CANVAS')) {name='canvas_create_intent';args={recipe:'nelson_siegel',parameters:{scenario:'baseline'},presentation:'inline'};}
  else if(user.includes('RCP_GHOST')) {
   const match=user.match(/(doc-[A-Za-z0-9_-]+)/);
   if(match) {name='canvas_patch';args={id:match[1],baseRevision:0,operations:[{op:'replace',path:'/variables/beta1/value',value:-2}],reason:'Host acceptance probe'};}
  }
 }
 const emit=o=>res.write('data: '+JSON.stringify(o)+'\n\n');
 res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
 const base={id:'chatcmpl-rcp',object:'chat.completion.chunk',created:Math.floor(Date.now()/1000),model:body.model};
 if(name && tools.includes(name)){
  emit({...base,choices:[{index:0,delta:{role:'assistant',tool_calls:[{index:0,id:'call_'+Date.now(),type:'function',function:{name,arguments:JSON.stringify(args)}}]},finish_reason:null}]});
  emit({...base,choices:[{index:0,delta:{},finish_reason:'tool_calls'}]});
 }else{
  emit({...base,choices:[{index:0,delta:{role:'assistant',content:contextReply??(name?'Requested tool unavailable.':'Host probe complete.')},finish_reason:null}]});
  emit({...base,choices:[{index:0,delta:{},finish_reason:'stop'}]});
 }
 res.end('data: [DONE]\n\n');
});
server.listen(0,'127.0.0.1',()=>writeFileSync(path.join(dir,'model-port'),String(server.address().port)));
