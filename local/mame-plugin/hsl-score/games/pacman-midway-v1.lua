-- Midway Pac-Man. Mode 2 waits for credit/start, mode 3 plays.
-- The old score can persist during the start tune, and attract mode plays a demo.
local phase="idle"
local lives,last,total,bonus
return function(t,reading,send,incident)
 local r,value=reading.raw,reading.visibleScore
 if t==1 then
  local p=manager.machine.ioport.ports
  p[":IN1"].fields["2 Players Start"]:set_value(0)
  p[":IN0"].fields["Service 1"]:set_value(0)
 end
 if phase=="idle" then
  if r.mode==2 and r.start==1 then phase="credit" end
  return
 end
 if phase=="credit" then
  if r.mode==2 and r.start==1 then return end
  if r.mode~=2 or r.start~=2 then return incident("initial_mode") end
  if r.players~=0 then return incident("two_players") end
  phase="selected"
  return
 end
 if r.players~=0 or r.player~=0 then return incident("two_players") end
 if phase=="selected" then
  if r.mode==2 and r.start==3 then return end
  if r.mode~=3 or r.stage~=0 then return incident("initial_mode") end
  if r.lives~=3 or r.spares~=2 or value~=0 then return incident("initial") end
  lives,last,total,bonus=3,0,0,false
  phase="allocated"
  return send("begin",{score=0})
 end
 if not value then return incident("unknown_read") end
 if phase=="allocated" then
  if r.mode~=3 or r.stage~=1 or value~=0 or r.lives~=3 or r.spares~=2 then return incident("initial") end
  phase="playing"
  return send("valid",{score=0})
 end
 if phase=="ending" then
  -- Another credit can immediately take us back to the selection screen.
  if (r.mode~=1 and r.mode~=2) or value~=last or r.lives~=0 then return incident("unstable_end") end
  phase="idle"
  return send("consolidated",{through=t-1,score=total})
 end
 if phase=="gameover" then
  if value~=last or r.lives~=0 then return incident("unstable_end") end
  if r.mode==3 and r.stage==7 then return end
  if r.mode~=1 then return incident("incomplete") end
  phase="ending"
  return send("end",{score=total})
 end
 if r.mode~=3 then return incident("incomplete") end
 -- Six BCD digits. The highest single award is the 5000-point fruit.
 local delta=(value-last)%1000000
 if delta>5000 or delta%10~=0 or (lives==0 and delta~=0) then return incident("ambiguous_counter") end
 local previous=total
 last,total=value,total+delta
 if r.lives~=lives then
  if r.lives==lives+1 and not bonus and previous<10000 and total>=10000 then
   bonus=true
  elseif r.lives~=lives-1 or r.stage~=4 then return incident("life_transition") end
  lives=r.lives
 end
 if r.stage==7 then
  if lives~=0 or r.spares~=255 then return incident("incomplete") end
  phase="gameover"
  send("provisional",{score=total})
 end
end
