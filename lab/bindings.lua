local m=manager.machine
local ok,why=pcall(function()
 for _,v in pairs(m.ioport.types) do
  if v.token=="UI_MENU" or v.token=="UI_PAUSE" or v.token=="UI_CANCEL" then
   local seq=m.ioport:type_seq(v.type,v.player,"standard")
   print("TEST "..v.token.." "..m.input:seq_to_tokens(seq))
  end
 end
end)
if not ok then print("TEST error "..tostring(why)) end
