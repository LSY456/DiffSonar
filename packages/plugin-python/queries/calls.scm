; Python call sites and import references (for Blast Radius)

(call
  function: (identifier) @call.name) @call.direct

(call
  function: (attribute
    attribute: (identifier) @call.name)) @call.member

(import_from_statement
  name: (dotted_name
    (identifier) @import.name)) @import.specifier
