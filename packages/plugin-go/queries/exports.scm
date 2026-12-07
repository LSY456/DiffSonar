; Go top-level definitions (exported visibility is filtered via isSymbolExported: ^[A-Z])

(source_file
  (function_declaration
    name: (identifier) @export.name)) @export.function

(source_file
  (type_declaration
    (type_spec
      name: (type_identifier) @export.name))) @export.type
