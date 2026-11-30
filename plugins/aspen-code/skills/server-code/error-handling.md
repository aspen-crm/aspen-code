# Trigger errors: what reaches the caller

The *Record Triggers* docs page (`aspen-docs`) covers field errors, record errors and `Err`, and
what each does to the batch. What it leaves out:

- **The `code` never reaches anyone.** The platform keeps only a rejection's message and, for a
  field error, its field name; the `code` passed to `FieldError::new` or `RecordError::new` is
  dropped. Every trigger rejection reaches the Data API as `INVALID_DATA` / `UNKNOWN_DATA`, and an
  `Err` as `before trigger error '<msg>'` (or `after trigger error`). An integration that needs a
  stable identifier gets it in the message text, or from a Web API endpoint, whose
  `ErrorResponse` carries its type.
