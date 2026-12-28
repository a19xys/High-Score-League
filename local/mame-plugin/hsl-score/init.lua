-- license:MIT
-- High Score League - MAME Lua score event writer
-- Single ordered attempt channel

local exports = {
  name = "hsl-score",
  version = "0.4.0",
  description = "High Score League score event writer",
  license = "MIT",
  author = { name = "High Score League" }
}

local hsl_score = exports
local folder
function hsl_score.set_folder(path)
  folder = path
end
function hsl_score.startplugin()
  assert(folder and os.getenv("HSL_ATTEMPT_ID"))
  hsl_score.attempt = dofile(folder .. "/core/attempt.lua")
  return hsl_score.attempt.start(folder)
end
return exports
