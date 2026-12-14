import { ACTION_HEADERS } from "@/lib/server/actions";

// Short share links (/p/bonk) open as Blinks too.
export const GET = () =>
  new Response(
    JSON.stringify({
      rules: [
        { pathPattern: "/p/*", apiPath: "/api/actions/p/*" },
        { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
      ],
    }),
    { headers: ACTION_HEADERS },
  );
export const OPTIONS = GET;
