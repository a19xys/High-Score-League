-- Separate mock observations, in the native Lua interpreter of MAME. No real session or delivery.
local folder=os.getenv("LAB_FOLDER")
local reader=os.getenv("LAB_READER")
local function fixture(sequence)
 local ram,events={},{}
 local reset,pause,tick
 local config={HSL_ATTEMPT_ID="reader-fixture",HSL_STRATEGY="invaders-game-mode-final-v1",
   HSL_READER=reader,HSL_ROM="invaders",HSL_DIPS=""}
 local machine={system={name="invaders"},video={speed_factor=1000,throttled=true,throttle_rate=1},
  ioport={ports={[":IN1"]={fields={["2 Players Start"]={set_value=function()end}}}}},
  devices={[":maincpu"]={spaces={program={read_u8=function(_,ad)return ram[ad]end}}}}}
 local env=setmetatable({
  os={getenv=function(k)return config[k]end},io={stdout={write=function()return true end,flush=function()return true end}},
  manager={machine=machine,ui={menu_active=false}},
  emu={app_version=function()return "0.287" end,
   add_machine_reset_notifier=function(f)reset=f end, add_machine_pause_notifier=function(f)pause=f end,
   add_machine_pre_save_notifier=function()end,add_machine_post_load_notifier=function()end,add_machine_stop_notifier=function()end, register_frame_done=function(f)tick=f end},
  require=function()return {encode=function(event)events[#events+1]=event;return "" end} end
 },{__index=_G})
 env.dofile=function(name)return assert(loadfile(name,"t",env))()end
 env.dofile(folder.."/core/attempt.lua").start(folder)
 reset()
 local function frame(mode,alive,ships,score,absent)
  local function bcd(n)return n//10*16+n%10 end
  ram={[0x20ef]=mode,[0x20e7]=alive,[0x21ff]=ships,[0x20f8]=bcd(score%100),[0x20f9]=bcd(score//100)}
  if absent then ram[absent]=nil end
  tick()
 end
 frame(0,0,0,0);frame(1,1,0,0)
 if sequence then
  for _,n in ipairs(sequence) do frame(1,1,n,0) end
  return events[#events]
 end
 frame(1,1,2,0)
 assert(events[#events].kind=="valid")
 return frame,events,reset,pause
end
local function run()
 assert(fixture({3,2}).kind=="valid" and fixture({2}).kind=="valid")
 for _,s in ipairs({{1,2},{4,2},{3,0,2},{3,1,2}}) do assert(fixture(s).reason=="initial_ships") end
 print("TEST initialization rejects 1, 4 and regression after loading 3")
 for _,ad in ipairs({0x20ef,0x20e7,0x21ff,0x20f8,0x20f9})do
  local f,e=fixture()
  f(1,1,2,0,ad)
  assert(e[#e].reason=="unavailable")
 end
 print("TEST 5 missing addresses rejected before fallback to zero")
 for _,action in ipairs({"rollover","reset","drop","pause","zero"}) do
  local f,e,reset,pause=fixture()
  if action=="rollover" or action=="reset" then
   for score=300,9900,300 do f(1,1,2,score) end
   if action=="reset" then reset()end
   f(1,1,2,0)
  elseif action=="drop" then f(1,1,2,200);f(1,1,2,0)
  elseif action=="pause" then f(1,1,2,200) end
  local value=action=="pause" and 200 or 0
  f(1,0,0,value);f(0,0,0,value)
  if action=="pause" then assert(e[#e].kind=="end");pause() end
  f(0,0,0,value)
  local last=e[#e]
  if action=="zero" or action=="rollover" then
   assert(last.kind=="consolidated" and last.score==(action=="zero" and 0 or 10000))
  else
   for _,v in ipairs(e)do assert(v.kind~="consolidated")end
   assert(last.reason==(action=="drop" and "ambiguous_counter" or action))
  end
  print("TEST "..action.." "..(last.reason or tostring(last.score)))
 end
 print("TEST all reader fixtures passed")
end
local ok,why=pcall(run)
if not ok then print("TEST failed "..tostring(why)) end
