const {connect}=require('./postgres.cjs')
const {DatabaseSync}=require('node:sqlite')
const {post}=require('../src/local/hsl-local-app/src/attempt/delivery.cjs')
const {player,other}=require('./db-private.json')
const assert=require('node:assert/strict')
const crypto=require('node:crypto')
const path=require('node:path')
const {readFileSync}=require('node:fs')
function packet(location){
 const db=new DatabaseSync(path.join(location,'attempts.sqlite'),{readOnly:true})
 const r=db.prepare("select * from attempt where state='published' order by rowid desc limit 1").get()
 db.close()
 return {run:r.run,n:r.n,body:Buffer.from(r.body).toString('base64'),sig:Buffer.from(r.sig).toString('base64')}
}
async function check(mode,location){
 const c=await connect()
 const msg=packet(location)
 const call=(data=msg,tok=player)=>post('http://127.0.0.1:36642','/api/submissions/attempts',tok,data)
 const status=async()=> (await c.query('select frozen_at,(select count(*)::int from public.submissions) rows,(select count(*)::int from hsl_attempt.results) results from public.week_competition_policies')).rows[0]
 try{
  console.log('before',await status())
  if(mode==='rollback'){
   assert.equal((await status()).rows,0)
   await c.query(`-- inject a failure in the test cluster only
    create function hsl_lab.force_rollback() returns trigger language plpgsql as $$begin raise exception 'test rollback after insert';end$$;
    create trigger rollback_f1 after insert on public.submissions for each row execute function hsl_lab.force_rollback()`)
   try{const r=await call();console.log('interruption',r);assert.equal(r.status,503)}
   finally{await c.query('drop trigger rollback_f1 on public.submissions;drop function hsl_lab.force_rollback()')}
   const after=await status()
   assert.deepEqual(after,{frozen_at:null,rows:0,results:0})
   console.log('rollback',after)
   return
  }
  if(mode==='negative'){
   const sig=Buffer.from(msg.sig,'base64');sig[4]^=1
   const wrong=await call({...msg,sig:sig.toString('base64')})
   console.log('altered',wrong.status,wrong.json.code);assert.equal(wrong.json.code,'SIGNATURE')
   const otherRes=await call(msg,other)
   console.log('other',otherRes.status);assert.equal(otherRes.status,403)
   await c.query('begin;set local role authenticated')
   try{await c.query("insert into public.submissions default values");throw Error('direct write!')}
   catch(e){assert.equal(e.code,'42501');console.log('direct write',e.code)}
   finally{await c.query('rollback')}
   return
  }
  const before=await status()
  const res=await call()
  console.log(res)
  if(mode==='repeat')assert.equal(res.status,200)
  assert.ok([200,201].includes(res.status))
  const {rows:[r]}=await c.query(`select s.id,s.score,s.is_hidden,s.is_valid,r.digest,r.signature,r.body,g.public_key
   from hsl_attempt.results r join public.submissions s on s.id=r.submission_id
   join hsl_attempt.sessions g on g.id=r.session_id where r.session_id=$1 and r.ordinal=$2`,[msg.run,msg.n])
  assert.equal(r.id,res.json.receipt)
  assert.equal(r.digest,res.json.hash)
  assert.equal(Number(r.score),JSON.parse(r.body).score)
  assert.equal(r.body.toString('base64'),msg.body)
  assert.equal(r.signature.toString('base64'),msg.sig)
  assert.ok(crypto.verify(null,r.body,{key:Buffer.from(r.public_key,'base64'),type:'spki',format:'der'},r.signature))
  assert.ok(r.is_valid&&!r.is_hidden)
  const after=await status()
  assert.ok(after.frozen_at&&after.results===after.rows&&after.rows===before.rows+(res.status===201?1:0))
  const html=await (await fetch('http://127.0.0.1:36642/ensayo')).text()
  assert.ok(html.includes('jugadorf2')&&html.includes(r.id)&&html.includes(String(r.score)))
  console.log('web + signature + body + database OK',r.score,after)
 }finally{await c.end()}
}
check(...process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1})
