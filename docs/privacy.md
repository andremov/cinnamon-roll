# Privacy

## The app

Cinnamon Roll can send anonymous usage data, so that we can tell which features are worth working on. It asks the first time it starts and sends none until you say yes. Settings > Privacy changes your answer. A build without a PostHog project key has no usage data at all, and neither asks nor shows that setting.

If you say yes, these events are sent, each at most once every time you run the app:

| Event | When |
| --- | --- |
| `app_opened` | The app starts, or you agree to share |
| `pattern_played` | A pattern starts playing |
| `recording_started` | A recording starts |
| `sound_previewed` | You listen to a sound in the Sounds tab |
| `sound_inserted` | You insert a sound from the Sounds tab |
| `assistant_used` | You send the assistant a message |

Each one carries the app's version, the operating system's name, the app theme, and a random number that stands for your copy of the app. Turning sharing off deletes that number.

Your code, the names of your files, folders and sounds, error messages and assistant chats are never included.

The code is in [`src/lib/usage.ts`](../src/lib/usage.ts).

## Sheet music

Importing a PDF or a picture offers to download Audiveris, the program that reads it, from GitHub. Nothing is downloaded until you agree. The reading happens on your computer, and your files are not sent anywhere.

## The website

[cinnamon-roll.app](https://cinnamon-roll.app) counts visits, clicks on the download buttons and copies of the example pattern. This includes the page you came from, your browser and device type, and your approximate location. It sets no cookies and stores nothing in your browser, so it cannot recognise you on a later visit. It counts nothing if your browser sends Do Not Track.

## Where it goes

Both use [PostHog](https://posthog.com/privacy), on servers in the United States. As with any request over the internet, PostHog's servers receive your IP address.
