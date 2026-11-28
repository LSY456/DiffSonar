; TypeScript / JavaScript export declarations

(export_statement
  declaration: [
    (function_declaration name: (identifier) @export.name)
    (class_declaration name: (type_identifier) @export.name)
    (interface_declaration name: (type_identifier) @export.name)
    (type_alias_declaration name: (type_identifier) @export.name)
    (lexical_declaration
      (variable_declarator name: (identifier) @export.name))
  ]) @export.declaration

(export_statement
  (export_clause
    (export_specifier
      name: (identifier) @export.name))) @export.named
