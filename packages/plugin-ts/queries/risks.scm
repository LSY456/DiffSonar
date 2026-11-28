; TypeScript / JavaScript deterministic AI risk patterns

; DS-ERR-001: Empty catch clause
(catch_clause
  body: (statement_block) @risk.catch_body) @risk.catch

; DS-TYPE-002: Explicit `any` type annotation or cast
(predefined_type) @risk.predefined_type

; DS-TEST-002: Skipped or focused tests (it.skip, test.only, describe.skip)
(call_expression
  function: (member_expression
    object: (identifier) @risk.test_runner
    property: (property_identifier) @risk.test_modifier)) @risk.test_call

; DS-TEST-001: Test assertion calls (expect, assert)
(call_expression
  function: (identifier) @risk.assertion_callee) @risk.assertion_call
