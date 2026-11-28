; TypeScript / JavaScript top-level and class symbol declarations

(function_declaration
  name: (identifier) @symbol.name
  parameters: (formal_parameters) @symbol.params) @symbol.function

(method_definition
  name: (property_identifier) @symbol.name
  parameters: (formal_parameters) @symbol.params) @symbol.method

(class_declaration
  name: (type_identifier) @symbol.name) @symbol.class

(interface_declaration
  name: (type_identifier) @symbol.name) @symbol.interface

(type_alias_declaration
  name: (type_identifier) @symbol.name) @symbol.type

(lexical_declaration
  (variable_declarator
    name: (identifier) @symbol.name
    value: (arrow_function
      parameters: (formal_parameters) @symbol.params))) @symbol.function
