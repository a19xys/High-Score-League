-- Synthetic observations in MAME's Lua. Never connect to the launcher or edit emulated RAM.
local reader=dofile(assert(os.getenv("LAB_READER")))
local strategy=os.getenv("LAB_FOLDER").."/games/pacman-midway-v1.lua"
local function fixture()
 local env=setmetatable({manager={machine={ioport={ports={
  [":IN1"]={fields={["2 Players Start"]={set_value=function()end}}},
  [":IN0"]={fields={["Service 1"]={set_value=function()end}}}
 }}}}},{__index=_G})
 local observe=assert(loadfile(strategy,"t",env))()
 local t,events,why=0,{},nil
 local function step(mode,start,stage,lives,points,p2)
  t=t+1
  local record={raw={mode=mode,start=start,stage=stage,player=0,players=p2 or 0,lives=lives,spares=(lives-1)%256},visibleScore=points}
  observe(t,record,function(k,v)events[#events+1]={k,v.score}end,function(reason) why=reason end)
  return why,events
 end
 step(1,0,3,1,700)
 step(2,1,0,0,700)
 return step
end
local function start()
 local step=fixture()
 step(2,2,0,0,700)
 step(2,3,0,3,700)
 step(3,0,0,3,0)
 local why,e=step(3,0,1,3,0)
 assert(not why and e[2][1]=="valid")
 return step
end
local function run()
 local read={get_rom_name=function()return "pacman" end,get_program_space=function()return {}end}
 local absent
 read.read_u8=function(_,ad)
  if absent==ad then return nil end
  return ({[0x4e80]=0x60,[0x4e81]=0x15,[0x4e82]=0x32})[ad] or 0
 end
 assert(reader.read_memory(read).visibleScore==321560)
 for _,offset in ipairs({0,3,4,9,0x14,0x15,0x70,0x80,0x81,0x82}) do
  absent=0x4e00+offset
  local ok,record=pcall(reader.read_memory,read)
  assert(not ok or not record.ok)
 end
 read.read_u8=function()return 0xfa end
 assert(not reader.read_memory(read).visibleScore)
 print("TEST BCD and ten missing inputs")
 assert(fixture()(2,2,0,0,100,1)=="two_players")
 assert(start()(3,0,3,3,nil)=="unknown_read")
 assert(start()(3,0,3,3,5001)=="ambiguous_counter")
 assert(start()(3,0,3,4,10)=="life_transition")
 assert(start()(1,0,0,0,0)=="incomplete")
 local down=start()
 down(3,0,3,3,2000)
 assert(down(3,0,3,3,100)=="ambiguous_counter")
 print("TEST rejects P2, absent reading, bad score, invalid bonus, early end, ambiguous score drop")
 local step=start()
 for j=1,200 do
  local why=step(3,0,3,j>=2 and 4 or 3,(j*5000)%1000000)
  assert(not why)
 end
 for i=3,0,-1 do
  local why,e=step(3,0,4,i,0)
  assert(not why and #e==2)
 end
 step(3,0,7,0,0)
 step(1,0,0,0,0)
 local why,e=step(2,0,0,0,0)
 assert(not why and #e==5 and e[5][1]=="consolidated" and e[5][2]==1000000)
 print("TEST bonus, losses, six-digit rollover, retained credit")
 local bad=start()
 for i=2,0,-1 do bad(3,0,4,i,0) end
 bad(3,0,7,0,0)
 bad(1,0,0,0,0)
 assert(bad(1,0,0,0,10)=="unstable_end")
 print("TEST all reader fixtures passed")
end
local ok,why=pcall(run)
if not ok then print("TEST failed "..tostring(why)) end
