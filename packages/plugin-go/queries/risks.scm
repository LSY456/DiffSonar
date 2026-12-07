; Go deterministic risk patterns

; DS-ERR-002: Defensive panic() guard calls
(call_expression
  function: (identifier) @risk.panic_callee
  (#eq? @risk.panic_callee "panic")) @risk.panic
