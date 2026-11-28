; Python function and class symbol declarations

(function_definition
  name: (identifier) @symbol.name
  parameters: (parameters) @symbol.params) @symbol.function

(class_definition
  name: (identifier) @symbol.name) @symbol.class
