; TypeScript / JavaScript call sites and import references (for Blast Radius)

(call_expression
  function: (identifier) @call.name) @call.direct

(call_expression
  function: (member_expression
    property: (property_identifier) @call.name)) @call.member

(import_specifier
  name: (identifier) @import.name) @import.specifier
