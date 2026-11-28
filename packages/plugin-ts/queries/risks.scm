; TypeScript / JavaScript deterministic AI risk patterns

; DS-ERR-001: Catch clauses (checked for empty or log-only swallowing)
(catch_clause
  body: (statement_block) @risk.catch_body) @risk.catch

; DS-ERR-002: Defensive throw statements
(throw_statement) @risk.throw

; DS-TYPE-002: Explicit `any` type annotation or cast
(predefined_type) @risk.predefined_type
(as_expression) @risk.as_expression

; DS-TEST-002: Skipped or focused tests (it.skip, test.only, describe.skip)
(call_expression
  function: (member_expression
    object: (identifier) @risk.test_runner
    property: (property_identifier) @risk.test_modifier)) @risk.test_call

; DS-TEST-001: Test assertion calls (expect, assert, expect*)
(call_expression
  function: (identifier) @risk.assertion_callee) @risk.assertion_call
