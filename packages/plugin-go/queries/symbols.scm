; Go function, method, struct, interface, and type symbol declarations

(function_declaration
  name: (identifier) @symbol.name
  parameters: (parameter_list) @symbol.params) @symbol.function

(method_declaration
  name: (field_identifier) @symbol.name
  parameters: (parameter_list) @symbol.params) @symbol.method

(type_spec
  name: (type_identifier) @symbol.name
  type: (interface_type)) @symbol.interface

(type_spec
  name: (type_identifier) @symbol.name
  type: (struct_type)) @symbol.class

(type_alias
  name: (type_identifier) @symbol.name) @symbol.type
