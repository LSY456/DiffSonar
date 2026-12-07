; Go call sites and import references (for Blast Radius)

(call_expression
  function: (identifier) @call.name) @call.direct

(call_expression
  function: (selector_expression
    field: (field_identifier) @call.name)) @call.member

(import_spec
  path: (interpreted_string_literal) @import.name) @import.specifier
