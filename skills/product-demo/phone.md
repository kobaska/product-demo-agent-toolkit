# Filming an iPhone app

The app runs in the iOS Simulator, on this Mac, with Xcode installed. Nothing is added to the
app. The first run takes a minute or two, to build what drives the simulator; later ones take
seconds. Android isn't supported.

## Get the app ready

1. Run the app in a simulator first (from Xcode, or the project's own command). Prefer a release
   build: a development one can open on its own launcher or developer menu, and draw buttons or
   warnings over the app. With Expo or React Native that's
   `npx expo run:ios --configuration Release`. If the user only has a development build, turn
   off what it draws in its developer menu first.
2. `explore <id> ios://<bundle id>`. Find the bundle id in the Xcode project, `app.json`, or
   `xcrun simctl listapps booted`. If several running simulators have the app it says so: name
   one, like `ios://com.acme.app?device=iPhone 17 Pro`.
3. If it's signed in to an account with real customers or real data, ask the user before doing
   anything that changes it.

Every run closes the app and opens it again, and the status bar says 9:41 with a full battery
while it's filmed.

## Start every run from the same place

A browser is new for each run; a phone isn't. What one run saves is there for the next, so a
film that adds a customer finds two of them by the third run. Before every `rehearse` and
`shoot`, put the app back as the film expects it, whichever way the app has:

- its own reset, seed command or test account, the best one if there is one;
- `xcrun simctl uninstall <device> <bundle id>` then `install` the `.app` again, which also signs
  it out and forgets permissions;
- deleting by hand, in `explore`, what the last run made.

If none of those work, have the film use something new each time (another name), and say so.

## What's different

- **`look`** lists what the app tells VoiceOver. A control with no name there shows as nothing:
  name it by a point on the screenshot (`click <id> 640,1210`). Screenshots are twice the
  screen's size in points, and points you give are in the screenshot's pixels.
- **`click`** taps. `--double` double taps, and `--hold 1` is a long press, held that many seconds.
- **`scroll`** swipes, so `--by` is how far the content moves, in points (a screen is about 850
  tall). Anything named by ref is scrolled to by itself.
- **`drag`** swipes from one thing to another: to pull a sheet down, swipe a row open, move a
  slider. Use `--hold 0.7` for what has to be picked up first, like a row to reorder.
- **`draw`** draws with a finger, like a signature: `draw <id> @e4 "0.1,0.7 0.2,0.2 0.3,0.7" "0.4,0.4 0.6,0.4"`,
  a line for each time the finger goes down, through points that are fractions of the element's box.
- **`press`** has `Enter`, `Backspace`, `Tab`, `Space`, and `Home` for the home screen.
- **`visit`** opens a link the app answers, whole: `visit <id> acme://orders/12`.
- **`hover`** touches nothing. Use it to highlight something.
- **`back`** only marks the last step undone: the app stays where it is, and you go back yourself.
- **`select`, `upload`, `--right` and `--with`** don't exist on a phone. For a photo, add it to the
  simulator first: `xcrun simctl addmedia <device> photo.jpg`.

## When something's in the way

- **A permission prompt.** Answer it before filming, so it isn't in the video:
  `xcrun simctl privacy <device> grant location com.acme.app` (or `camera`, `photos`,
  `microphone`, `contacts`). Notifications can't be granted this way: tap Allow once in `explore`.
- **No keyboard in the video.** The simulator is using the Mac's. Ask the user to turn off I/O >
  Keyboard > Connect Hardware Keyboard in the Simulator app.
- **It "went on before the screen settled".** Something on the screen never stops moving. If it's
  only decoration, carry on.

## The look

A phone's video starts in a phone, with a finger's dot. For a landscape video with a lot of space
around the phone, try `"shape": "portrait"`, or `"window"` with an `x` to put the phone to one
side.
