; Python deterministic AI risk patterns

; DS-ERR-001: Except clause bodies (checked for pass / ellipsis / print-only)
(except_clause
  (block) @risk.except_body) @risk.except

; DS-ERR-002: Defensive raise statements
(raise_statement) @risk.raise

; DS-TEST-001: Python assert statements & assertion helper calls
(assert_statement) @risk.assert_statement
(call
  function: (attribute
    attribute: (identifier) @risk.assertion_method)) @risk.assertion_call

; DS-TEST-002: Decorators (checked for pytest.mark.skip / unittest.skip)
(decorator) @risk.decorator
