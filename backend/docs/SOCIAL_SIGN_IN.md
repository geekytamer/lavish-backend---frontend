# Continue with Google / Apple (server 1.49.0, app 2.41.0)

Customers can sign up and sign in with their Google or Apple account. Stores and
admins keep their email + password.

## How it works
1. The app asks `GET /api/auth/providers`. It shows a button only for what the server has turned on.
2. The customer picks their Google or Apple account on the phone. Google / Apple give the app an "ID token".
3. The app sends it to `POST /api/auth/social` `{provider, idToken, nonce?, name?}`.
4. The server checks the token with Google's / Apple's public keys (made for our app, not expired, not changed).
5. Then:
   - the Google/Apple account was used before → that account signs in;
   - else its email (proven by Google/Apple) matches a **customer** account → the same account opens
     (password still works too);
   - email of a store/admin account → refused (`SOCIAL_EMAIL_NOT_CUSTOMER`);
   - else a new customer account is made (`isNew: true`). Apple "Hide my email" gives a relay address;
     with no email at all the account gets a placeholder that is never shown or mailed.
6. The answer says `needsMobile: true` when the account has no mobile. The app then shows **Add your mobile**
   once (Oman, +968, can be skipped) because gifts find people by mobile.

Accounts made this way have no password (sign in with the button). Table `user_logins` (made at start)
links each Google/Apple account to our user.

## Server settings (.env)
These are **public IDs, not secrets**. Leave one out and that button stays hidden.

| Setting | What it is | Where to find it |
|---|---|---|
| `GOOGLE_WEB_CLIENT_ID` | Google "Web client" OAuth ID (`….apps.googleusercontent.com`). Android sends tokens for it. | Firebase → Authentication → Sign-in method → Google → Web SDK configuration → Web client ID |
| `GOOGLE_IOS_CLIENT_ID` | iOS OAuth client ID | `CLIENT_ID` in `GoogleService-Info.plist` (Firebase → Project settings → iOS app) |
| `APPLE_BUNDLE_ID` | the iPhone app's bundle ID | Xcode / App Store Connect |
| `APPLE_SERVICE_ID` | Services ID for Apple sign-in on Android | Apple Developer → Identifiers → Services IDs |
| `PUBLIC_URL` | already set; Apple returns to `PUBLIC_URL/api/auth/apple/callback` | |

Restart the server after changing them.

## Console steps (the owner does these)

### Google (Android first, works without the Apple account)
1. Firebase console, project **lavish-b708f** → Authentication → Get started → Sign-in method → **Google** → Enable,
   choose the support email, Save. This makes the "Web client" ID. Copy it into `GOOGLE_WEB_CLIENT_ID`.
2. Firebase → Project settings → Your apps → Android `app.lavishlook` → **Add fingerprint**: add the SHA-1 **and** SHA-256 of
   - the upload key (`android/key.properties` keystore): `keytool -list -v -keystore <your .jks> -alias <alias>`;
   - Google Play's app signing key: Play Console → the app → Test and release → App integrity → App signing;
   - the debug key, for test builds from your computer: `keytool -list -v -keystore %USERPROFILE%\.android\debug.keystore -alias androiddebugkey -storepass android`.
3. Google Cloud console (same project) → Google Auth Platform → Branding: app name "Lavish Look", support email, logo,
   links to the privacy policy and terms, authorised domain `lavishlook.app`. Audience → **Publish app** (else only test users can sign in).
4. No new `google-services.json` is needed: the app gets the IDs from the server.

### Google on iPhone
5. Firebase → Project settings → **Add app → iOS**, bundle ID as in Xcode. Download `GoogleService-Info.plist`
   (don't add it to the project). Send Claude the two lines `CLIENT_ID` and `REVERSED_CLIENT_ID` (public, not secret):
   Claude adds the URL scheme to `ios/Runner/Info.plist` and turns on `kGoogleSignInOnIphone`.
   Put `CLIENT_ID` in `GOOGLE_IOS_CLIENT_ID`.

### Apple (needs the Apple Developer account)
6. developer.apple.com → Certificates, Identifiers & Profiles → Identifiers → the app's App ID → tick **Sign In with Apple** → Save.
   Then tell Claude: it adds the capability to `Runner.entitlements` and turns on `kAppleSignInOnIphone`
   (adding it before step 6 would stop iPhone builds). Put the bundle ID in `APPLE_BUNDLE_ID`.
7. For Android: Identifiers → **+** → Services IDs → description "Lavish Look sign in", identifier e.g. `app.lavishlook.signin` →
   Register. Open it → tick Sign In with Apple → Configure: primary App ID = the app; Domains `api.lavishlook.app`;
   Return URL `https://api.lavishlook.app/api/auth/apple/callback` → Save. Put the identifier in `APPLE_SERVICE_ID`.
8. Emails to "Hide my email" addresses: Certificates, Identifiers & Profiles → Services → **Sign in with Apple for Email
   Communication** → Configure → add the domain and the address the server sends from (the Resend sender). The domain needs
   SPF (Resend already sets it up). Without this Apple drops our order emails to those customers.

## Still to do later (not in 1.49.0)
- **Delete my account in the app.** Apple requires it for any app where people can make an account (and for Sign in
  with Apple the server must then tell Apple, which needs a private key from Apple). Planned as its own task.
- Customers who signed up with a button can't set a password yet (they don't need one).
- The mobile number is not checked with a code. Anyone can type any number (same as before 1.49.0).
