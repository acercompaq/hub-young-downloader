# hub-young-downloader
A tool that allows you to create an ofline backup of your books on HUB Young and HUB Kids

## Requirements

- [Node](https://nodejs.org/) >= 14.0
- Windows 10 or higher (The script hasn't been tested on other platforms, but it may work.)
- Chromium browser (Chrome, edge, ecc), firefox is fine, only if you know what you are doing

## Installation

1. Download the source code from [here](https://github.com/Leone25/hub-young-downloader/archive/refs/heads/main.zip) or click the above green button `Code` and click `Download Zip`
2. Extract the zip file in a new folder and open it
3. Open the folder in a terminal
   1. If you are on Windows 11, just right click and press `Open with Windows Terminal`
   2. If you are on Windows 10, hold `shift` on your keyboard and right click on a white space, then press `Open command window here`
4. Type in the terminal:
   ```shell
   npm i
   ```


## How to Use

### Log in with your email (easiest)

1. Run the script:
   ```shell
   node index.js
   ```
2. Pick the platform (`hubyoung` or `hubkids`).
3. Enter your HUB Scuola email and password. The password is not shown while you type, and it is never saved anywhere.
4. The script lists every book on your account. Type the numbers of the ones you want, for example `1,3,5-7`, or `all`.

Useful options:

- `node index.js -p hubyoung -e you@example.com` asks only for the password.
- `-l` only lists your books, with their volume IDs, and exits.
- `-a` downloads every book without asking.
- `-v 12345` (or `-v 12345,67890`) downloads those volume IDs directly.

### Use a token instead

If you'd rather not log in through the script, press Enter at the email prompt (or pass `-t <token>`) and paste the token by hand:

1. Open and log in to your HUB Scuola account in your web browser.
2. Open any book in the web reader.
3. Open the developer tools with F12 and refresh the page, now go under the network tab, on the list select the request that only has the volume ID (the blue one in the example below), then scroll down to the bottom in the new menu that opened, and copy the value where it says `token-session` (the red thing in the example, copy only the stuff that is where the red box is), and paste it when the program asks for a token.
![network tab](/network%20tab.png)
4. Enter the volume ID when asked (or pass `-v <volume ID>`): it's the number in the url https://young.hubscuola.it/viewer/########?page=1. Listing your books (`-l` or the picker) only works when you log in with your email.

## Disclaimer

Remember that you are responsible for what you are doing on the internet and even tho this script exists it might not be legal in your country to create personal backups of books.

I may or may not update it depending on my needs tho I'm open to pullup requests, please check [CONTRIBUTING](CONTRIBUTING.md).

## Licence

This software uses the MIT License

