-- Native input-only trial. The controls are outside the packaged plugin.
local m=manager.machine
local a=m.devices[":maincpu"].spaces["program"]
local p=m.ioport.ports
local action=os.getenv("SCENARIO")
local t=0
emu.register_frame_done(function()
 t=t+1
 p[":IN1"].fields["Coin 1"]:set_value(t>=79 and t<85 and 1 or 0)
 p[":IN1"].fields["1 Player Start"]:set_value(t>=129 and t<133 and 1 or 0)
 if t>=138 and t<=141 then print("TEST RAM "..t.." "..a:read_u8(0x21ff)) end
 if t==150 then
  if action=="reset" then m:soft_reset()
  elseif action=="save" then m:save("lab")
  elseif action=="load" then m:load("lab")
  elseif action=="speed" then m.video.throttled=false
  elseif action=="dip" then p[":IN2"]:field(3).user_value=1
  elseif action=="pause" then emu.pause();emu.unpause() end
 end
 if t==151 and action=="speed" then m.video.throttled=true end
 if t==165 then m:exit() end
end,"trial")
