---
name: identity-provider
description: "Connect Auth0 to an InStore tenant so store staff sign in to the InStore POS with their Auth0 users and the StoreAssociate or StoreManager Store Role: the Auth0 application, API, roles and login Action, the tenant's IdP configuration with the client secret added by the user, and checking tokens for the roles claim."
metadata:
  contentType: REFERENCE
---

# Connect Auth0 to the InStore POS

End state: the Auth0 tenant has the POS application, the API and the two roles, the InStore tenant's IdP configuration points at that Auth0 tenant, and a test user signs in to the InStore POS with a role.

Store staff are managed in Auth0, not in InStore ([Store roles](https://docs.commercetools.com/instore/use-the-instore-center/store-roles.md)). InStore validates each user's token against the tenant's IdP configuration and reads the user's roles from it.

This setup supports Auth0 only. Create the Store Roles first ([store-roles](./store-roles.md)).

## Prerequisites

Use the AskUserQuestion tool to confirm each with the user, one at a time, before Step 1.

1. The environment is connected to the Project: the [setup](./setup.md) use case is done.
2. The tenant ID, from **InStore Center > Environment > Integration Settings**. It has 16 characters in four groups, like `1971-6e97-2631-13cd`.
3. Admin access to the user's Auth0 tenant, for example `https://<tenant>.us.auth0.com`.
4. InStore Center admin rights on this tenant, and the InStore token from [setup](./setup.md#step-1-sign-in-to-the-tenant), Step 1.

## Step 1: Check the Store Roles

Run `roles` to check the two Store Roles are there with their permissions:

```bash
node <skill-dir>/scripts/identity-provider.mjs roles --project-key <project-key> --region <region>
```

If `differences` lists a role, the user fixes it in the InStore Center first ([store-roles](./store-roles.md)).

## Step 2: Get the values for this region

```bash
node <skill-dir>/scripts/identity-provider.mjs urls --project-key <project-key> --region <region> --tenant-id <tenant-id>
```

It prints the values Auth0 needs: `application` (the callback, logout and web origin URLs), `api` (the audience the tokens are issued for, signed with RS256) and `rolesClaim`. Show them to the user. Every URL is region-specific, which is why they come from the script and not from memory.

## Step 3: Configure Auth0

Use the AskUserQuestion tool to ask "Do you want me to walk you through this in Auth0?" and go one screen at a time, asking "done or stuck?" after each.

1. **Applications > Applications > Create Application**: type **Regular Web Applications**, named for example `InStore POS - <tenant name>`. On **Settings**, enter the `application` URLs from Step 2: Allowed Callback URLs, Allowed Logout URLs and Allowed Web Origins. Save.
2. On the same **Settings** page, note the **Client ID**, and the **Client Secret**. The client secret is needed in Step 4, and the user copies it there themselves.
3. **Applications > APIs > Create API**: name for example `InStore POS API`, **Identifier** = the `api` audience from Step 2, **Signing Algorithm** RS256. On its **Application Access** tab, allow the application from step 1 user access.
4. **User Management > Roles**: create `StoreAssociate` and `StoreManager`, named exactly like the Store Roles of Step 1.
5. Auth0 leaves roles out of tokens by default, so add a Post Login Action: **Actions > Library > Build Custom**, name `Add Roles to Token`, trigger **Login / Post Login**, code below. Click **Deploy**, then **Actions > Triggers > Post Login**, drag the action into the flow, and click **Apply**.

   ```javascript
   exports.onExecutePostLogin = async (event, api) => {
     const roles = event.authorization?.roles || [];
     // InStore reads roles from both tokens.
     api.idToken.setCustomClaim("https://instore.app/roles", roles);
     api.accessToken.setCustomClaim("https://instore.app/roles", roles);
   };
   ```

6. **User Management > Users > Create User**; on the user's **Roles** tab, assign `StoreAssociate` or `StoreManager`. For the first sign-in at a new location, use a `StoreManager` user: it registers the devices and activates the location.

The Auth0 authority and issuer is `https://<tenant>.auth0.com/` (or a custom domain), with the trailing slash.

## Step 4: Write the tenant's IdP configuration

```bash
node <skill-dir>/scripts/identity-provider.mjs init --project-key <project-key> --region <region> \
  --authority https://<tenant>.us.auth0.com --client-id <Client ID from Step 3>
```

It reads Auth0's discovery document and writes `./.commercetools-instore/<project-key>/idp-config.json` with `type` `auth0`, `issuer` and `jwksUri` as Auth0 publishes them, the region's `redirectUri` and `audience`, `rolesClaim` `roles` and `rolesNamespace` `https://instore.app/roles` (the claim the Action sets). Options: `--issuer` (see below), `--audience`, `--roles-claim`, `--roles-namespace`, `--no-roles-namespace`.

Without `--authority` and `--client-id`, as in [express setup](./express-setup.md), the file gets an empty `authority` and `clientId` for the user to fill in with the secret, so it can be written before the Auth0 application exists. Its `issuer` is the audience value, and `check` fills `jwksUri` (and an emptied `issuer`) from Auth0.

Then the user adds the **Client Secret** to that file, in their own editor, as the value of `"clientSecret"`. The client secret is never asked for in the chat and never printed by a script. The file is readable by the user only and git-ignored.

A working configuration has this shape, with `issuer` set to the same value as `audience`:

```json
{
  "type": "auth0",
  "authority": "https://<your-tenant>.us.auth0.com",
  "clientId": "<Client ID>",
  "clientSecret": "<Client Secret, added by the user>",
  "issuer": "<the audience init writes for the region>",
  "audience": "<the audience init writes for the region>",
  "redirectUri": "https://app.instore-pos.<region>.commercetools.com/callback",
  "scope": "openid profile email offline_access",
  "jwksUri": "https://<your-tenant>.us.auth0.com/.well-known/jwks.json",
  "rolesClaim": "roles",
  "rolesNamespace": "https://instore.app/roles"
}
```

Set it with `init --issuer audience`. `check` then warns about the issuer, because Auth0 publishes its own; the sign-in decides.

## Step 5: Check it

```bash
node <skill-dir>/scripts/identity-provider.mjs check --project-key <project-key> --region <region> [--token-file <file>]
```

Without a token it checks the required fields, the client secret's presence (never its value), the region's redirect URI and audience, and that `issuer` and `jwksUri` match Auth0: a trailing-slash difference in `issuer` alone makes every token fail. With `--token-file` holding a test user's **access** token, it also decodes the token on this machine and checks `aud`, `iss` and the roles claim, then lists the roles in `tokenRoles`. Use the AskUserQuestion tool to ask the user whether they match the Store Role names. Use this instead of pasting tokens into an online decoder: a token grants access while it is valid.

## Step 6: Apply it to the tenant

```bash
node <skill-dir>/scripts/identity-provider.mjs apply --project-key <project-key> --region <region> --tenant-id <tenant-id>
```

This only shows `request`: the URL and the body with the client secret masked. It is a `PUT`, so it replaces the tenant's whole IdP configuration, and POS sign-in uses the new one at once. Show it to the user and use the AskUserQuestion tool to get an explicit yes.

After the yes, send it with the stored InStore token from [setup](./setup.md#step-1-sign-in-to-the-tenant), Step 1. With none, or when a run reports 401 or 403, the user signs in again in their own terminal with the run's `login.command` as described there; never ask for the password or token in the chat. Then:

```bash
node <skill-dir>/scripts/identity-provider.mjs apply --project-key <project-key> --region <region> --tenant-id <tenant-id> --confirmed
```

The script validates the configuration again and sends nothing if a check fails. HTTP 401 or 403 means the token expired or belongs to another tenant: the user signs in again, and you run `instore-tenant.mjs switch` if needed.

## Step 7: Sign in to the POS

Get the POS URL with `urls --tenant-id <id> --location-id <id> [--workstation-id <id>]` (format `{POS host}/{tenant ID}/{location ID}/{workstation ID}/`, see [Access the InStore POS](https://docs.commercetools.com/instore/implement-instore/modules/instore-auth.md#access-the-instore-pos)). The user signs in with a test user. A location that is not active yet opens device registration, which needs a role with the `DeviceManagement` permission.

## Failure reading

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `client-secret` fails in `check` | The user has not added the Client Secret to the file | The user copies it from Auth0 into the file as `"clientSecret"`, in their own editor. |
| Sign-in fails with an invalid client, or after `apply` nothing signs in | The client secret in the file differs from the Auth0 application's | The user copies the secret again from Auth0 into the file, then runs `check` and `apply` again. |
| Auth0 rejects the login with a callback or redirect error | The callback URL in Auth0 differs from `redirectUri` | Enter the Step 2 callback URL in the application's Settings. |
| `issuer` or `jwks-uri` fails in `check` | Typed by hand, or a trailing slash differs | Run `init --replace` to take them from discovery again; the user re-adds the client secret. |
| `token-audience` fails | No user access to the API granted, or an ID token was checked | Grant the POS application access to the API; check an access token. |
| `token-roles` fails | No role assigned, or the Action is not in the Post Login flow | Assign the role; check the Action is deployed and in the Post Login flow. |
| Signed in, but POS functions are missing | The role names differ from the Store Roles, or a permission is `False` | Rename one side so they match exactly; compare the role's permissions with `roles`. |
| `token-store-roles` warns | The token's roles are neither StoreAssociate nor StoreManager | Rename the Auth0 role, unless the environment has a Store Role with that name. |
| `apply` returns 401 or 403 | Expired InStore token, or one for another tenant | The user signs in again with the run's `login.command`; then run `instore-tenant.mjs switch` for this tenant. |

## Checklist

- [ ] StoreAssociate and StoreManager exist in the InStore Center, and `roles` found no differences
- [ ] The Auth0 application is a Regular Web Application with the Step 2 URLs, and the API, roles and Post Login Action are set up
- [ ] The user added the Client Secret to the configuration file themselves, and `check` shows `client-secret` passing
- [ ] `check` passed, with a test user's access token where one was available
- [ ] The user approved the `apply` request before `--confirmed` ran
- [ ] A test user signed in to the POS
