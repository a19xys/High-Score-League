const fs=require('node:fs'),path=require('node:path'), assert=require('node:assert/strict')
const sha=buf=>require('node:crypto').createHash('sha256').update(buf).digest('hex')
const hash=p=>sha(fs.readFileSync(p))
const root=path.dirname(__dirname),folder=path.join(__dirname,'library','Space Invaders')
const inventory=dir=>fs.readdirSync(dir,{recursive:true}).filter(x=>fs.statSync(path.join(dir,x)).isFile()).sort()
const files=inventory(folder),source=inventory(process.env.QA_PACK)
assert.deepEqual(files,source)
for(const f of files)assert.equal(hash(path.join(folder,f)),hash(path.join(process.env.QA_PACK,f)))
const pack=hash(folder+'/competition-manifest.json')
const asar=require('../src/local/hsl-local-app/node_modules/@electron/asar'), build=[]
process.chdir(path.join(root,'src/local/hsl-local-app'))
for(const dir of ['dist']){
 const cwd=dir+'/win-unpacked',res=cwd+'/resources',bundle=res+'/app.asar'
 const names=asar.listPackage(bundle)
 assert.equal(JSON.parse(asar.extractFile(bundle,'package.json')).hslF2,true)
 const forbidden=names.filter(s=>/(?:^|[\\/])(?:lab|player\.json|db-private\.json|controls\.lua|pgdata|attempts\.sqlite|.*\.hslpack\.zip|roms)(?:$|[\\/])/i.test(s))
 assert.deepEqual(forbidden,[])
 const list=['gui/attempt-main.js','gui/attempt-preload.js','gui/main.js','gui/renderer/attempt.js','gui/renderer/attempt.html','gui/renderer/styles/attempt.css',...fs.readdirSync('src/attempt').map(x=>'src/attempt/'+x)]
 if(dir==='dist'){
  for(const name of list)assert.equal(sha(asar.extractFile(bundle,path.normalize(name))),hash(name),name)
  for(const name of ['core/attempt.lua','games/invaders-game-mode-final-v1.lua','init.lua'])assert.equal(hash(res+'/hsl/mame-plugin/hsl-score/'+name),hash('../mame-plugin/hsl-score/'+name))
 }
 build.push({dir,exe:hash(cwd+'/High Score League.exe'),asar:hash(bundle),plugin:hash(res+'/hsl/mame-plugin/hsl-score/core/attempt.lua'),hslF2:true,forbidden,compared:dir==='dist'?list.length+3:0})
}
console.log(JSON.stringify({identicalPackFiles:files.length,manifest:pack,build},null,2))
