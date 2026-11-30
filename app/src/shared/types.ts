// D1 の行の形（migrations/0001_init.sql）。画面と API で同じものを使う。

export type List = { id: string; name: string; sort: number };

export type Task = {
  id: string;
  list_id: string | null;
  parent_id: string | null;
  title: string;
  note: string;
  date: string | null;
  repeat: string | null;
  done_at: string | null;
  sort: number;
  created_at: string;
  updated_at: string;
};

export type Data = { lists: List[]; tasks: Task[] };

/** バケットリストの id（ほかのリストと並べず、「すべて」のいちばん下に置く） */
export const BUCKET = "bucket";
