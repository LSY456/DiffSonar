; Python deterministic AI risk patterns

; DS-ERR-001: Except clause bodies (checked for pass / ellipsis / print-only)
(except_clause
  (block) @risk.except_body) @risk.except

; DS-TEST-001: Python assert statements
(assert_statement) @risk.assert_statement

; DS-TEST-002: Decorators (checked for pytest.mark.skip / unittest.skip)
(decorator) @risk.decorator
