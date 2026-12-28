-- P1 and the strategy declared in the manifest-covered pack. The pack reads all addresses.
local previousShips,allocationTap,allocated
local prev,active,initial,score,provisional,finish,last,loaded
return function(t,r,send,incident)
 local mode,alive,ships=r.raw.game_mode_0x20EF,r.raw.player1_alive_0x20E7,r.raw.p1_ships_remaining_0x21FF
 local value=r.visibleScore
 if not (value and ships) or (alive~=0 and alive~=1) or (mode~=0 and mode~=1) then return incident("unknown_read") end
 if not prev and mode~=0 then return incident("missing_baseline") end
 if t==1 then manager.machine.ioport.ports[":IN1"].fields["2 Players Start"]:set_value(0) end
 if finish then
  if mode~=0 or value~=last or alive~=0 or ships~=0 then return incident("unstable_end") end
  send("consolidated",{through=finish,score=score})
  active=false;finish=nil
 elseif mode==1 and prev==0 then
  active=true;initial=false;loaded=ships==3;score=0;last=0;provisional=nil
  send("begin",{score=value,alive=alive,ships=ships})
  -- Attract mode may leave two reserves in RAM. Require a *new*
  -- load and allocation by this game before accepting that same value.
  if ships==2 and previousShips==2 then
   allocated=false
   allocationTap=manager.machine.devices[":maincpu"].spaces["program"]:install_write_tap(
    0x21ff,0x21ff,"hsl_invaders_reserves",function(_,v)
     if v==3 then loaded=true elseif loaded and v==2 then allocated=true end
    end)
  elseif ships~=0 and ships~=3 then return incident("initial") end
  if value~=0 or alive~=1 then return incident("initial") end
 elseif active then
  if not initial then
   if mode~=1 then return incident("initial_mode") end
   if value~=0 then return incident("initial_score") end
   if alive~=1 then return incident("initial_player") end
   -- The ROM loads all three lives before allocating P1. Both writes can
   -- fall between samples. A stale demo value alone proves nothing.
   if ships==3 then loaded=true
   elseif ships==2 then
    if not allocationTap or allocated then
     if allocationTap then allocationTap:remove();allocationTap=nil end
     initial=true;send("valid",{score=value,ships=ships})
    end
   elseif ships~=0 or loaded then return incident("initial_ships") end
  elseif provisional and (value~=last or alive~=0 or ships~=0) then
   return incident("ambiguous_counter")
  elseif mode==0 then
   if not provisional or value~=last then return incident("incomplete") end
   finish=t;send("end",{score=score})
  else
   if value~=last then
    local delta=(value-last)%10000
    if delta>300 or delta%10~=0 or (value<last and alive~=1) then return incident("ambiguous_counter") end
    score=score+delta;last=value
   end
   if alive==0 and ships==0 and not provisional then
    provisional=t;send("provisional",{score=score,alive=alive,ships=ships})
   end
  end
 end
 prev=mode;previousShips=ships
end
