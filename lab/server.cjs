const path=require('node:path')
const next=require('../src/node_modules/next')
const http=require('node:http')
const dir=path.resolve(__dirname,'../src')
for(const k of Object.keys(process.env))if(/SUPABASE|VERCEL|HSL_|DATABASE_URL|AWS_|^PG/.test(k))delete process.env[k]
Object.assign(process.env,{NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',HSL_F2_LAB:'local',HSL_F2_API_PASSWORD:require('./db-private.json').api})
process.chdir(dir)
const host='127.0.0.1',port=36642,app=next({dev:false,dir,hostname:host,port})
const handle=app.getRequestHandler()
app.prepare().then(()=>{
 http.createServer((req,res)=>{
  const p=req.url.split('?')[0]
  if(req.headers.host!=='127.0.0.1:36642'||!(['/ensayo','/api/launcher/competition/sessions','/api/submissions/attempts'].includes(p)||/^\/api\/admin\/(submissions|competition-sessions)\/[0-9a-f-]{36}$/.test(p)||p.startsWith('/_next/static/'))){
   res.writeHead(404);res.end();return
  }
  handle(req,res)
 }).listen(port,host,()=>console.log('F2 listening',process.pid))
})
