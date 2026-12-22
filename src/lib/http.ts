export const ok = (data: unknown) => Response.json(data);
export const fail = (message: string, status = 400) => Response.json({ error: message }, { status });
export const errMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function body<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}
