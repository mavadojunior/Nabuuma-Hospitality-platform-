import { describe, expect, it } from "vitest";
import {
  exportSPKI,
  generateKeyPair,
  SignJWT,
  type JWTVerifyGetKey,
} from "jose";
import {
  AuthenticationError,
  JoseJwtVerifier,
  type JwtAuthenticationConfig,
} from "../src/infrastructure/authentication";

const config: JwtAuthenticationConfig = {
  issuer: "https://identity.example.test",
  audience: "nabuuma-api",
  jwksUri: "https://identity.example.test/.well-known/jwks.json",
  algorithms: ["RS256"],
};

const subject = "11111111-1111-4111-8111-111111111111";
const organisationId = "22222222-2222-4222-8222-222222222222";

async function createHarness() {
  const { privateKey, publicKey } = await generateKeyPair("RS256");

  const keySet: JWTVerifyGetKey = async () => publicKey;
  const verifier = new JoseJwtVerifier(config, keySet);

  const sign = async (
    overrides: {
      issuer?: string;
      audience?: string;
      organisationId?: string;
      roles?: readonly string[];
      expiresIn?: string;
    } = {},
  ): Promise<string> => {
    return new SignJWT({
      organisation_id:
        overrides.organisationId ?? organisationId,
      roles: overrides.roles ?? ["LEARNER"],
    })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject(subject)
      .setIssuer(overrides.issuer ?? config.issuer)
      .setAudience(overrides.audience ?? config.audience)
      .setIssuedAt()
      .setExpirationTime(overrides.expiresIn ?? "5m")
      .sign(privateKey);
  };

  return { verifier, sign };
}

describe("JoseJwtVerifier", () => {
  it("verifies a signed JWT and returns trusted application claims", async () => {
    const h = await createHarness();
    const token = await h.sign();

    await expect(h.verifier.verify(token)).resolves.toEqual({
      subject,
      organisationId,
      roles: ["LEARNER"],
    });
  });

  it("rejects a token signed by an untrusted key", async () => {
    const h = await createHarness();
    const { privateKey } = await generateKeyPair("RS256");

    const token = await new SignJWT({
      organisation_id: organisationId,
      roles: ["LEARNER"],
    })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject(subject)
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(
      h.verifier.verify(token),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("rejects the wrong issuer", async () => {
    const h = await createHarness();

    await expect(
      h.verifier.verify(
        await h.sign({
          issuer: "https://attacker.example.test",
        }),
      ),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("rejects the wrong audience", async () => {
    const h = await createHarness();

    await expect(
      h.verifier.verify(
        await h.sign({
          audience: "different-api",
        }),
      ),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("rejects an expired token", async () => {
    const h = await createHarness();

    await expect(
      h.verifier.verify(
        await h.sign({ expiresIn: "-1s" }),
      ),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("rejects an unsupported application role", async () => {
    const h = await createHarness();

    await expect(
      h.verifier.verify(
        await h.sign({ roles: ["ADMIN"] }),
      ),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("rejects a token without an organisation", async () => {
    const { privateKey, publicKey } =
      await generateKeyPair("RS256");

    const verifier = new JoseJwtVerifier(
      config,
      async () => publicKey,
    );

    const token = await new SignJWT({
      roles: ["LEARNER"],
    })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject(subject)
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(
      verifier.verify(token),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("rejects a token without a subject", async () => {
    const { privateKey, publicKey } =
      await generateKeyPair("RS256");

    const verifier = new JoseJwtVerifier(
      config,
      async () => publicKey,
    );

    const token = await new SignJWT({
      organisation_id: organisationId,
      roles: ["LEARNER"],
    })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(
      verifier.verify(token),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("rejects required temporal claim omissions", async () => {
    const { privateKey, publicKey } =
      await generateKeyPair("RS256");

    const verifier = new JoseJwtVerifier(
      config,
      async () => publicKey,
    );

    const base = () =>
      new SignJWT({
        organisation_id: organisationId,
        roles: ["LEARNER"],
      })
        .setProtectedHeader({ alg: "RS256" })
        .setSubject(subject)
        .setIssuer(config.issuer)
        .setAudience(config.audience);

    const withoutIssuedAt = await base()
      .setExpirationTime("5m")
      .sign(privateKey);

    const withoutExpiration = await base()
      .setIssuedAt()
      .sign(privateKey);

    await expect(
      verifier.verify(withoutIssuedAt),
    ).rejects.toBeInstanceOf(AuthenticationError);

    await expect(
      verifier.verify(withoutExpiration),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

  it.each([
    {
      name: "empty roles",
      roles: [],
    },
    {
      name: "unsupported role",
      roles: ["ADMIN"],
    },
    {
      name: "mixed trusted and unsupported roles",
      roles: ["LEARNER", "ADMIN"],
    },
  ])("rejects $name", async ({ roles }) => {
    const h = await createHarness();

    await expect(
      h.verifier.verify(
        await h.sign({ roles }),
      ),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("deduplicates trusted application roles", async () => {
    const h = await createHarness();

    await expect(
      h.verifier.verify(
        await h.sign({
          roles: [
            "LEARNER",
            "TRAINER",
            "LEARNER",
          ],
        }),
      ),
    ).resolves.toEqual({
      subject,
      organisationId,
      roles: ["LEARNER", "TRAINER"],
    });
  });

  it.each([
    "",
    "   ",
  ])(
    "rejects an invalid organisation claim: %j",
    async (invalidOrganisationId) => {
      const h = await createHarness();

      await expect(
        h.verifier.verify(
          await h.sign({
            organisationId:
              invalidOrganisationId,
          }),
        ),
      ).rejects.toBeInstanceOf(AuthenticationError);
    },
  );

  it("rejects unsigned alg=none tokens", async () => {
    const h = await createHarness();
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const token = `${encode({ alg: "none", typ: "JWT" })}.${encode({
      iss: config.issuer,
      aud: config.audience,
      sub: subject,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 300,
    })}.`;

    await expect(h.verifier.verify(token)).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("rejects HS256 public-key confusion against the RS256 policy", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const verifier = new JoseJwtVerifier(config, async () => publicKey);
    const publicKeyText = await exportSPKI(publicKey);
    const token = await new SignJWT({ organisation_id: organisationId, roles: ["LEARNER"] })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(subject)
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode(publicKeyText));

    // The attacker's HMAC signature uses only the public key material.
    void privateKey;
    await expect(verifier.verify(token)).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("rejects an algorithm outside the configured allowlist", async () => {
    const { privateKey, publicKey } =
      await generateKeyPair("ES256");

    const verifier = new JoseJwtVerifier(
      config,
      async () => publicKey,
    );

    const token = await new SignJWT({
      organisation_id: organisationId,
      roles: ["LEARNER"],
    })
      .setProtectedHeader({ alg: "ES256" })
      .setSubject(subject)
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(
      verifier.verify(token),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

  it("rejects a token before its not-before time", async () => {
    const { privateKey, publicKey } =
      await generateKeyPair("RS256");

    const verifier = new JoseJwtVerifier(
      config,
      async () => publicKey,
    );

    const token = await new SignJWT({
      organisation_id: organisationId,
      roles: ["LEARNER"],
    })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject(subject)
      .setIssuer(config.issuer)
      .setAudience(config.audience)
      .setIssuedAt()
      .setNotBefore("5m")
      .setExpirationTime("10m")
      .sign(privateKey);

    await expect(
      verifier.verify(token),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });

});
