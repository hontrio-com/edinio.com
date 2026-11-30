import test from "node:test";
import assert from "node:assert/strict";

/*
 * `sendAutomationEmail`: un e-mail REFUZAT nu e un e-mail trimis.
 *
 * Biblioteca de trimitere nu arunca la un refuz: intoarce `{ error }`. Pana la etapa E4 a lucrarii „magazine si
 * roluri”, functia nu citea raspunsul, deci socotea trimis orice e-mail pentru care exista o cheie in mediu, iar
 * numarul raportat de cronul de e-mailuri automate numara incercarile. Proba ruleaza functia adevarata, cu biblioteca
 * adevarata, si ii da un raspuns de retea fals.
 */

const EMAIL = { key: "proba", subject: "Subiect", html: "<p>Text</p>" };

async function cuRaspuns(raspuns: () => Response | Promise<Response>, fapta: (cereri: Request[]) => Promise<void>) {
  const cereri: Request[] = [];
  const adevarat = globalThis.fetch;
  const eroare = console.error;
  console.error = () => {};
  globalThis.fetch = (async (intrare: RequestInfo | URL, optiuni?: RequestInit) => {
    cereri.push(new Request(intrare, optiuni));
    return raspuns();
  }) as typeof fetch;
  try {
    await fapta(cereri);
  } finally {
    globalThis.fetch = adevarat;
    console.error = eroare;
  }
}

test("fara cheie in mediu nu se incearca nimic", async () => {
  const cheie = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    const { sendAutomationEmail } = await import("@/lib/email-automations");
    await cuRaspuns(() => new Response("{}", { status: 200 }), async (cereri) => {
      assert.equal(await sendAutomationEmail("om@exemplu.test", EMAIL), false);
      assert.equal(cereri.length, 0);
    });
  } finally {
    if (cheie !== undefined) process.env.RESEND_API_KEY = cheie;
  }
});

test("⚠ un e-mail refuzat de serviciu NU e socotit trimis; unul primit, da", async () => {
  const cheie = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = "cheie-de-proba";
  try {
    const { sendAutomationEmail } = await import("@/lib/email-automations");

    await cuRaspuns(
      () => new Response(JSON.stringify({ id: "e-mail-1" }), { status: 200, headers: { "content-type": "application/json" } }),
      async (cereri) => {
        assert.equal(await sendAutomationEmail("om@exemplu.test", EMAIL), true);
        assert.equal(cereri.length, 1, "o singura cerere catre serviciu");
        assert.match(cereri[0].url, /\/emails$/);
      },
    );

    /* Cheie gresita, prea multe cereri, adresa respinsa: biblioteca intoarce eroarea, nu o arunca. */
    for (const [stare, corp] of [
      [401, { name: "validation_error", message: "API key is invalid" }],
      [429, { name: "rate_limit_exceeded", message: "Too many requests" }],
      [422, { name: "validation_error", message: "Invalid `to` field" }],
    ] as const) {
      await cuRaspuns(
        () => new Response(JSON.stringify(corp), { status: stare, headers: { "content-type": "application/json" } }),
        async () => {
          assert.equal(await sendAutomationEmail("om@exemplu.test", EMAIL), false, `raspunsul ${stare} nu e o trimitere`);
        },
      );
    }

    /* Un raspuns care nu e JSON (o pagina de eroare a unui intermediar): tot refuz. */
    await cuRaspuns(() => new Response("<html>502</html>", { status: 502 }), async () => {
      assert.equal(await sendAutomationEmail("om@exemplu.test", EMAIL), false);
    });
  } finally {
    if (cheie === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = cheie;
  }
});
