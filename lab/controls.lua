-- Controller for automated tests only. Not part of the launcher.
local two=os.getenv("LAB_MODE")=="two"
local m=manager.machine
local a=m.devices[":maincpu"].spaces["program"]
local p=m.ioport.ports
local t,start,n,prev=0,(os.getenv("LAB_LATE")=="1" and 865 or 79),0,0
emu.register_frame_done(function()
 t=t+1
 local v=a:read_u8(0x20ef)
 if prev==1 and v==0 then
  n=n+1;start=t+300
  if os.getenv("LAB_MODE")=="last" then emu.pause();emu.unpause() end
  if two then print(string.format("TEST marker %02x%02x",a:read_u8(0x20f9),a:read_u8(0x20f8))) end
 end
 prev=v
 local i=t-start
 p[":IN1"].fields["Coin 1"]:set_value(n<2 and i>=0 and i<6 and 1 or 0)
 p[":IN1"].fields["1 Player Start"]:set_value(n<2 and i>=50 and i<54 and 1 or 0)
 p[":CONTP1"].fields["P1 Button 1"]:set_value(v==1 and i%8<4 and 1 or 0)
 if two then
  p[":CONTP1"].fields["P1 Right"]:set_value(n==1 and i>=445 and i<453 and 1 or 0)
  if n==2 and i>=-280 then m:exit() end
 elseif os.getenv("LAB_MODE")=="last" and n==1 and i>=-280 then m:exit()
 elseif n==1 and v==1 and i==180 then emu.pause() end
end,"lab")
