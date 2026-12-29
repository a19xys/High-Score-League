import test from "node:test";
import assert from "node:assert/strict";
import { humanizeSupabaseError } from "../lib/auth/validation.ts";

test("unknown provider details stay out of public forms", () => {
  assert.equal(humanizeSupabaseError("Invalid login credentials"), "Email o contraseña incorrectos.");
  assert.equal(humanizeSupabaseError("unknown 500: /tmp/auth.log", "Inténtalo de nuevo."), "Inténtalo de nuevo.");
  assert.doesNotMatch(humanizeSupabaseError("internal provider error"), /provider|internal/i);
  assert.doesNotMatch(humanizeSupabaseError("password error"), /supabase|password/i);
});
