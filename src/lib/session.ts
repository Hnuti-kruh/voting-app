import { cookies } from "next/headers";
import { readSession, SESSION_COOKIE } from "@/lib/auth";

export async function getRequestSession() {
    const cookieStore = await cookies();
    return readSession(cookieStore.get(SESSION_COOKIE)?.value);
}