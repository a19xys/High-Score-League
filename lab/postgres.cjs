const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process')
const {Client}=require('pg')
const data=path.join(__dirname,'pgdata'),cfg=path.join(__dirname,'db-private.json')
const bind={host:'127.0.0.1',port:56642,database:'hsl_f2'}
const bin=path.join(__dirname,'node_modules/@embedded-postgres/windows-x64/native/bin')
function ctl(tool,args){
 const r=spawnSync(path.join(bin,tool+'.exe'),args,{cwd:__dirname,windowsHide:true,stdio:'inherit'})
 if(r.status!==0)throw Error(tool+' failed '+r.status)
}
async function connect(db='hsl_f2'){
 const q=JSON.parse(fs.readFileSync(cfg))
 if(!['hsl_f2','postgres'].includes(db))throw Error('wrong database')
 const c=new Client({...bind,user:'lab_owner',password:q.owner,database:db,ssl:false,connectionTimeoutMillis:4000})
 await c.connect()
 const {rows:[r]}=await c.query("select current_database() db, current_user u, inet_server_addr()::text h,inet_server_port() p, current_setting('data_directory') dir")
 if(r.db!==db||r.u!=='lab_owner'||r.h!=='127.0.0.1/32'&&r.h!=='127.0.0.1'||r.p!==bind.port||path.resolve(r.dir)!==data)throw Error('refusing database')
 return c
}
const migrationPath=path.join(__dirname,'../src/supabase/migrations')
async function main(mode){
 if(mode==='init'){
  const secret=()=>crypto.randomBytes(32).toString('hex')
  const s={owner:secret(),api:secret(),player:secret(),other:secret(),admin:secret()}
  fs.writeFileSync(cfg,JSON.stringify(s),{flag:'wx'})
  const passwd=path.join(__dirname,'pw')
  fs.writeFileSync(passwd,s.owner+'\n',{flag:'wx'})
  try{ctl('initdb',['-D',data,'-U','lab_owner','--pwfile='+passwd,'--auth=scram-sha-256','--no-locale','--encoding=UTF8'])}
  finally{fs.unlinkSync(passwd)}
 }
 if(mode==='stop')return ctl('pg_ctl',['stop','-D',data,'-m','fast','-w'])
 if(['init','start'].includes(mode)){
  ctl('pg_ctl',['start','-D',data,'-l',path.join(__dirname,'pg.log'),'-o','-h 127.0.0.1 -p '+bind.port,'-w'])
  if(mode==='start')return
  const c=await connect('postgres')
  await c.query('create database hsl_f2');await c.end()
 }
 const c=await connect()
 try{
  if(mode==='init'||mode==='baseline'){
   await c.query(fs.readFileSync(path.join(__dirname,'bootstrap.sql'),'utf8'))
   for(const name of fs.readdirSync(migrationPath).sort().filter(f=>/^00.*\.sql$/.test(f))){
    console.log(name)
    await c.query(fs.readFileSync(path.join(migrationPath,name),'utf8'))
   }
   await c.query('commit')
  }else if(mode==='apply'){
   const q=JSON.parse(fs.readFileSync(cfg))
   await c.query('begin')
   await c.query("create role f2_web login password '"+q.api+"'")
   await c.query(fs.readFileSync(path.join(migrationPath,'20261216170255_attempt_sessions.sql'),'utf8'))
   await c.query(fs.readFileSync(path.join(migrationPath,'20261227115435_attempt_administration.sql'),'utf8'))
   await c.query(fs.readFileSync(path.join(__dirname,'seed.sql'),'utf8'))
   for(const [i,t] of [q.player,q.other,q.admin].entries()){
    await c.query("insert into hsl_lab.tokens values ($1,$2,now()+interval '24 hours')",[crypto.createHash('sha256').update(t).digest('hex'),'a0000000-0000-4000-8000-00000000000'+(i+1)])
   }
   await c.query('commit')
  }else {
   console.log((await c.query("select current_database(),version(),to_regclass('public.submissions')")).rows)
  }
 }finally{await c.end()}
}
module.exports={connect,bind}
if(require.main===module)main(process.argv[2]).catch(e=>{console.error(e.message,e.position,e.detail?.slice(0,100));process.exitCode=1})
