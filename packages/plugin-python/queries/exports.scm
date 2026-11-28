; Python top-level public definitions (symbols not starting with '_' are filtered in adapter)

(module
  (function_definition
    name: (identifier) @export.name)) @export.function

(module
  (class_definition
    name: (identifier) @export.name)) @export.class

(module
  (decorated_definition
    definition: (function_definition
      name: (identifier) @export.name))) @export.decorated_function
