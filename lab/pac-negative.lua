-- Ordinary inputs plus one incompatible setting per disposable run.
local m=manager.machine
local a=m.devices[":maincpu"].spaces["program"]
local p=m.ioport.ports
local mode=os.getenv("SCENARIO")
local t=0
emu.register_frame_done(function()
 t=t+1
 if mode=="players" then
  p[":IN0"].fields["Coin 1"]:set_value(((t>=300 and t<306) or (t>=320 and t<326)) and 1 or 0)
  p[":IN1"].fields["2 Players Start"]:set_value(t>=350 and t<356 and 1 or 0)
  if t==360 then print("TEST selected="..a:read_u8(0x4e70)) end
 end
 if t==370 then
  if mode=="service" then p[":IN1"]:field(16).user_value=0 end
  if mode=="rack" then p[":IN0"]:field(16).user_value=0 end
  if mode=="difficulty" then p[":DSW1"]:field(64).user_value=0 end
  if mode=="pause" then emu.pause();emu.unpause() end
  if mode=="reset" then m:soft_reset() end
 end
 if t==400 then m:exit() end
end,"negative")
