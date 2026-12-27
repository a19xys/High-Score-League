-- Inputs only. Cross-check P1 by decoding the on-screen score tiles.
local m=manager.machine
local a=m.devices[":maincpu"].spaces["program"]
local p=m.ioport.ports
local t,n,start,prev=0,0,300,0
emu.register_frame_done(function()
 t=t+1
 local v=a:read_u8(0x4e00)
 if t>400 and prev==3 and v==1 then
  local s={}
  for i=0x43f0,0x43ff do table.insert(s,string.format("%02x",a:read_u8(i))) end
  print("TEST tiles "..table.concat(s," "))
  n=n+1;start=t+120
 end
 prev=v
 local i=t-start
 p[":IN0"].fields["Coin 1"]:set_value(n<2 and i>=0 and i<6 and 1 or 0)
 p[":IN1"].fields["1 Player Start"]:set_value(n<2 and i>=50 and i<56 and 1 or 0)
 p[":IN0"].fields["P1 Right"]:set_value(n==1 and i>=285 and i<405 and 1 or 0)
 if n==2 and i>=-100 then m:exit() end
end,"lab")
