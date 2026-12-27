-- Observe RAM on ordinary coin and P1 inputs, never write game memory.
local m=manager.machine
local a=m.devices[":maincpu"].spaces["program"]
local p=m.ioport.ports
for k,port in pairs(p) do for n,f in pairs(port.fields) do print(k,n,f.mask,f.user_value) end end
local two=os.getenv("PAC_TWO")=="1"
local t,last=0,nil
emu.register_frame_done(function()
 t=t+1
 local s={}
 for _,i in ipairs({0,3,4,9,0x14,0x15,0x70,0x80,0x81,0x82,0x83}) do
  table.insert(s,string.format("%02x",a:read_u8(0x4e00+i)))
 end
 local snapshot=table.concat(s," ")
 if t>=285 and snapshot~=last then print(t,snapshot);last=snapshot end
 local i=t%7000
 p[":IN0"].fields["Coin 1"]:set_value((i>=300 and i<305 or i>=324 and i<330) and 1 or 0)
 p[":IN1"].fields[two and "2 Players Start" or "1 Player Start"]:set_value(i>=350 and i<356 and 1 or 0)
 if t>12500 then m:exit() end
end,"observe")
