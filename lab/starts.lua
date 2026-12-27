-- Native input sweep. No ROM writes. Each soft reset starts a new trial.
local m=manager.machine
local a=m.devices[":maincpu"].spaces["program"]
local p=m.ioport.ports
local i,t,begin,done,limit=0,0,nil,false,tonumber(os.getenv('SWEEP_N') or '1')
local start,coin,duration,last,history,valid,err
local counts={}
local tap=a:install_write_tap(0x21ff,0x21ff,'reserves',function(_,v) if t>0 then print('WRITE',t,v) end end)
local function init()
 i=i+1;t=0;begin=nil;valid=false;err=nil;done=false;history={};last=''
 start=tonumber(os.getenv('SWEEP_START')) or 90+(i*37)%360
 coin=tonumber(os.getenv('SWEEP_COIN')) or (start-10-(i*41)%(start-64))
 duration=tonumber(os.getenv('SWEEP_LEN')) or (1+i%18)
end
init()
local listener=emu.add_machine_reset_notifier(function()if done then init() end end)
emu.register_frame_done(function()
 if done or not tap or not listener then return end
 t=t+1
 local mode,alive,ships=a:read_u8(0x20ef),a:read_u8(0x20e7),a:read_u8(0x21ff)
 local score=a:read_u8(0x20f9)*256+a:read_u8(0x20f8)
 local snapshot=string.format("%d/%d/%d/%04x",mode,alive,ships,score)
 if snapshot~=last then
  table.insert(history,t..":"..snapshot)
  last=snapshot
 end
 if not begin and mode==1 then begin=t
 elseif begin and not valid then
  if mode~=1 or alive~=1 or score~=0 or ships>2 then err=err or snapshot end
  if ships==2 and mode==1 and score==0 and alive==1 then valid=t end
 end
 local function press(port,field,from,len)
  p[port].fields[field]:set_value(t>=from and t<from+len and 1 or 0)
 end
 press(":IN1","Coin 1",coin,math.min(6,start-coin-1))
 press(":IN1","1 Player Start",start,duration)
 if (begin and t>begin+16) or t>start+40 then
  local reason=err or (valid and "OK" or "NO_START")
  counts[reason]=(counts[reason] or 0)+1
  print("TEST",reason,i,coin,start,duration,table.concat(history,","));io.stdout:flush()
  done=true
  if i>=limit then for k,v in pairs(counts) do print("TOTAL",k,v) end;m:exit() else m:soft_reset() end
 end
end,"sweep")
