-- Midway "pacman" only. The power-on RAM test writes non-BCD values.
-- Decode after allocation. Invalid digits must never become zero.
local function bcd(v)
 if v%16>9 or v//16>9 then return nil end
 return (v//16)*10+v%16
end
return {read_memory=function(h)
 if h.get_rom_name()~="pacman" then return {ok=false} end
 local space=h.get_program_space()
 local function byte(offset) return h.read_u8(space,0x4e00+offset) end
 local r={mode=byte(0),start=byte(3),stage=byte(4),player=byte(9),players=byte(0x70),
          lives=byte(0x14),spares=byte(0x15)}
 for _,key in ipairs({"mode","start","stage","player","players","lives","spares"}) do
  if r[key]==nil then return {ok=false} end
 end
 local l,m,u=bcd(byte(0x80)),bcd(byte(0x81)),bcd(byte(0x82))
 return {ok=true,raw=r,visibleScore=l and m and u and (l+m*100+u*10000) or nil}
end}
