import { Schema } from "effect";

export const TodoId = Schema.NonEmptyTrimmedString.pipe(Schema.brand("TodoId"));
export type TodoId = typeof TodoId.Type;

export const Todo = Schema.Struct({
  id: TodoId,
  title: Schema.NonEmptyTrimmedString,
  done: Schema.Boolean,
});
export type Todo = typeof Todo.Type;
