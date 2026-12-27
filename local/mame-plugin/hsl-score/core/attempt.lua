-- One ordered stream. Only the launcher can confirm persistence.
local M={}
function M.start(folder)
 local json=require("hsl-score.core.json")
 local run=assert(os.getenv("HSL_ATTEMPT_ID"))
 local strategy=assert(os.getenv("HSL_STRATEGY"))
 assert(strategy:match("^[a-z0-9._%-]+$"))
 local observe=dofile(folder.."/games/"..strategy..".lua")
 local game=dofile(assert(os.getenv("HSL_READER")))
 local t,seq,id=0,0,0
 local active,bad,reset=false,false,false
 local function send(kind,data)
  if bad and kind~="stop" then return end
  if kind=="begin" then id=id+1; active=true end
  if kind=="consolidated" then active=false end
  seq=seq+1
  data=data or {}
  data.run=run; data.seq=seq; data.frame=t; data.kind=kind; data.id=id
  -- The next pulse also detects an orphaned emulator when the pipe is closed.
  if not io.stdout:write("HSL1|"..json.encode(data).."\n") or not io.stdout:flush() then
   bad=true;manager.machine:exit()
  end
 end
 local function incident(why,scope)
  if bad then return end
  send("incident",{reason=why,scope=scope or (active and "attempt" or "future")})
  bad=true
 end
 local helpers={
  get_rom_name=function() return manager.machine.system.name end,
  get_game_name=function() return manager.machine.system.description end,
  get_program_space=function() return manager.machine.devices[":maincpu"].spaces["program"] end,
  read_u8=function(space,address)
   local b=space:read_u8(address)
   assert(math.type(b)=="integer" and b>=0 and b<256,"unavailable")
   return b
  end
 }
 local function check()
  local m=manager.machine
  local video=m.video
  if m.system.name~=os.getenv("HSL_ROM") then return incident("configuration","shared") end
  for port,mask,val in os.getenv("HSL_DIPS"):gmatch("([^,;]+),(%d+),(%d+);") do
   local field=m.ioport.ports[port]:field(tonumber(mask))
   if field.mask~=tonumber(mask) or field.user_value~=tonumber(val) then return incident("dip") end
  end
  if manager.ui.menu_active~=false then return incident("menu") end
  if video.speed_factor~=1000 or video.throttled~=true or video.throttle_rate~=1 then return incident("speed") end
  local r=game.read_memory(helpers)
  if not r.ok then return incident("unknown_read") end
  if t==1 then send("ready",{rom=m.system.name,strategy=strategy}) end
  observe(t,r,send,incident)
  if t%300==0 then send("pulse") end
 end
 send("hello",{version=emu.app_version()})
 M.reset=emu.add_machine_reset_notifier(function()
  if reset then incident("reset") end
  reset=true
 end)
 M.save=emu.add_machine_pre_save_notifier(function() incident("save") end)
 M.load=emu.add_machine_post_load_notifier(function() incident("load") end)
 M.pause=emu.add_machine_pause_notifier(function()
  if not manager.machine.exit_pending then incident("pause") end
 end)
 M.stop=emu.add_machine_stop_notifier(function() send("stop") end)
 emu.register_frame_done(function()
  if bad or not reset then return end
  t=t+1
  local ok,err=pcall(check)
  if not ok then incident("unavailable");print(tostring(err)) end
 end,"hsl-attempt")
end
return M
