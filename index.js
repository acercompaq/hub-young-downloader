import Database from "better-sqlite3";
import AdmZip from "adm-zip";
import PDFMerger from "pdf-merger-js";
import fetch from "node-fetch";
import fsExtra from "fs-extra";
import fs from "fs/promises";
import yargs from "yargs";
import PromptSync from "prompt-sync";
import { login, listBooks, parseSelection } from "./hub-api.js";

const prompt = PromptSync({ sigint: true });

const argv = yargs(process.argv)
    .option("platform", {
        alias: "p",
        description:
            'Platform to download from, either "hubyoung" or "hubkids"',
        type: "string",
		choices: ["hubyoung", "hubkids"]
    })
    .option("volumeId", {
        alias: "v",
        description: "Volume ID of the book to download (comma-separated for several). Leave out to pick from your books",
        type: "string",
    })
    .option("token", {
        alias: "t",
        description: "Token of the user (skips the login)",
        type: "string",
    })
    .option("email", {
        alias: "e",
        description: "Email to log in with (the password is always asked, hidden)",
        type: "string",
    })
    .option("list", {
        alias: "l",
        description: "Only list the books on the account, don't download",
        type: "boolean",
        default: false
    })
    .option("all", {
        alias: "a",
        description: "Download every book on the account without asking",
        type: "boolean",
        default: false
    })
    .option("file", {
        alias: "f",
        description: "The output file (defaults to book name)",
        type: "string",
    })
	.option("noCleanUp", {
		alias: "n",
		description: "Don't clean up the temp folder after merging",
		type: "boolean",
		default: false
	})
    .help()
    .alias("help", "h").argv;



(async () => {
    let platform = argv.platform;

    while (!platform) {
        platform = prompt(
            "Input the platform (either 'hubyoung' or 'hubkids'): "
        );
        if (platform !== "hubyoung" && platform !== "hubkids") {
            console.log(
                "Invalid platform, please input either 'hubyoung' or 'hubkids'"
            );
            platform = null;
        }
    }
    platform = platform === "hubyoung" ? "young" : "kids";

    let token = argv.token;
    let sessionId = null;
    if (!token) ({ token, sessionId } = await getTokenByLogin(platform));

    let volumeIds = argv.volumeId
        ? String(argv.volumeId).split(",").map(v => v.trim()).filter(Boolean)
        : [];

    if (!sessionId && argv.list) {
        fail("Listing your books needs a login with your email, it doesn't work with a token.");
    }
    // With a pasted token there is no account session to list books with,
    // so ask for the volume ID like before.
    while (!sessionId && volumeIds.length === 0) {
        const answer = prompt("Input the volume ID (several separated by commas): ", "");
        volumeIds = answer.split(",").map(v => v.trim()).filter(Boolean);
    }

    if (volumeIds.length === 0 || argv.list) {
        console.log("Fetching your books...");
        const books = await listBooks(sessionId);
        if (books.length === 0) fail("No books found on this account");
        books.forEach((b, i) => console.log(`${String(i + 1).padStart(3)}. ${b.title} (${b.id})`));
        if (argv.list) return;

        let indexes = argv.all ? books.map((_, i) => i) : null;
        while (!indexes) {
            const answer = prompt("Which books do you want? (e.g. 1,3,5-7 or all): ");
            indexes = parseSelection(answer, books.length);
            if (!indexes) console.log(`Please enter numbers between 1 and ${books.length}, or "all"`);
        }
        volumeIds = indexes.map(i => books[i].id);
    }

    if (argv.file && volumeIds.length > 1) {
        fail("--file can only be used when downloading a single book");
    }

    const failedBooks = [];
    for (const [i, volumeId] of volumeIds.entries()) {
        if (volumeIds.length > 1) console.log(`\n[${i + 1}/${volumeIds.length}] Book ${volumeId}`);
        try {
            await downloadBook(platform, volumeId, token, argv.file);
        } catch (e) {
            if (volumeIds.length === 1) throw e;
            console.error(`Error: ${e.message || e}`);
            failedBooks.push(volumeId);
        }
    }
    if (failedBooks.length > 0) {
        fail(`${failedBooks.length} of ${volumeIds.length} books failed: ${failedBooks.join(", ")}`);
    }
})().catch(e => {
    console.error("Error:", e.message || e);
    process.exit(1);
});

async function getTokenByLogin(platform) {
    let email = argv.email;
    if (!email) {
        email = prompt("Input your email (or press Enter to paste a token instead): ", "").trim();
        if (!email) {
            let token = "";
            while (!token) token = prompt("Input the token: ", "").trim();
            return { token, sessionId: null };
        }
    }
    let password = "";
    // Hidden input: nothing is echoed, and the password is never stored.
    while (!password) password = prompt.hide("Input your password: ");
    console.log("Logging in...");
    const session = await login(email, password, platform);
    console.log("Logged in.");
    return session;
}

async function downloadBook(platform, volumeId, token, outputFile) {
	await fsExtra.ensureDir("temp");

	// make sure folder is empty
	await fs.readdir("temp").then(async files => {
		for (const file of files) {
			await fsExtra.remove(`temp/${file}`);
		}
	});

	console.log("Fetching book info...");

	let title;

    let response = await fetch("https://ms-api.hubscuola.it/me" + platform + "/publication/" + volumeId, { method: "GET", headers: { "Token-Session": token, "Content-Type": "application/json" } });
    const code = response.status;
    if (code === 500) {
        fail("Volume ID not valid");
    } else if (code === 401) {
        fail("Token Session not valid, you may have copied it wrong or you don't own this book.");
    } else if (!response.ok) {
        fail(`Could not fetch book info (HTTP ${code})`);
    }
    let result = await response.json();
    title = result.title || `book-${volumeId}`;
    console.log(`Downloading "${title}"...`);

	console.log("Downloading chapter...");

	var res = await fetch(
		`https://ms-mms.hubscuola.it/downloadPackage/${volumeId}/publication.zip?tokenId=${token}`,
		{ headers: { "Token-Session": token } }
	);
	if (res.status !== 200) {
		fail(`API error while downloading the publication package: HTTP ${res.status}`);
	}
	const publicationBuffer = Buffer.from(await res.arrayBuffer());
	if (!isZip(publicationBuffer)) {
		fail("The publication package is not a valid zip file");
	}

	console.log("Extracting...");

    const zip = new AdmZip(publicationBuffer);
    zip.extractAllTo("temp/extracted-files", true);

	console.log("Reading chapter list...");

	let db = new Database(
		"./temp/extracted-files/publication/publication.db",
		{
            readonly: true,
        }
	);

    const row = db.prepare("SELECT offline_value FROM offline_tbl WHERE offline_path=?").get(`me${platform}/publication/${volumeId}`);
	db.close();
    if (!row) fail("Chapter list not found in the publication package");

    let chapters = JSON.parse(row.offline_value).indexContents?.chapters || [];
    if (chapters.length === 0) fail("This book has no chapters listed");

	console.log(`Downloading pages (${chapters.length} chapters)...`);

    // Ordered list of folders (one per downloaded chapter) to merge.
    const chapterDirs = [];
    const failed = [];
    let counter = 0;

    async function downloadChapter(chapterId) {
        const url = `https://ms-mms.hubscuola.it/public/${volumeId}/${chapterId}.zip?tokenId=${token}&app=v2`;
        let buffer;
        try {
            const chapterRes = await fetch(url, { headers: { "Token-Session": token } });
            if (!chapterRes.ok) {
                console.warn(`  Chapter ${chapterId}: HTTP ${chapterRes.status}, skipping`);
                return false;
            }
            buffer = Buffer.from(await chapterRes.arrayBuffer());
        } catch (e) {
            console.warn(`  Chapter ${chapterId}: network error (${e.message}), skipping`);
            return false;
        }
        if (!isZip(buffer)) {
            console.warn(`  Chapter ${chapterId}: response is not a zip file, skipping`);
            return false;
        }
        // Each chapter gets its own folder, whatever the zip's inner layout is.
        const dir = `temp/build/${String(counter++).padStart(4, "0")}-${chapterId}`;
        try {
            new AdmZip(buffer).extractAllTo(dir, true);
        } catch (e) {
            console.warn(`  Chapter ${chapterId}: could not extract zip (${e.message}), skipping`);
            return false;
        }
        if ((await findPdfs(dir)).length === 0) {
            console.warn(`  Chapter ${chapterId}: no PDF pages inside, skipping`);
            return false;
        }
        chapterDirs.push(dir);
        return true;
    }

    // Try every chapter. If a chapter has no zip of its own, try its
    // sub-chapters (children that are objects with their own chapterId).
    async function walk(chapter, depth) {
        const id = chapter?.chapterId;
        const subChapters = Array.isArray(chapter?.children)
            ? chapter.children.filter(c => c && typeof c === "object" && c.chapterId != null)
            : [];
        if (id != null) {
            console.log(`${"  ".repeat(depth)}- ${chapter.title || id}`);
            if (await downloadChapter(id)) return;
        }
        if (subChapters.length > 0) {
            for (const sub of subChapters) await walk(sub, depth + 1);
        } else if (id != null) {
            failed.push(chapter.title || id);
        }
    }

	for (const chapter of chapters) {
        await walk(chapter, 0);
    }

    if (chapterDirs.length === 0) {
        fail("No chapter could be downloaded, so no PDF was created. Check that the token is valid and you own this book.");
    }

	console.log("Merging pages...");

	const merger = new PDFMerger();
    let pageCount = 0;
    for (const dir of chapterDirs) {
        for (const file of await findPdfs(dir)) {
            await merger.add(file);
            pageCount++;
        }
    }
    const output = outputFile || `${sanitizeFileName(title)}.pdf`;
    await merger.save(output);

    if (!argv.noCleanUp) fsExtra.removeSync("temp");

    console.log(`Book saved to "${output}" (${pageCount} page files from ${chapterDirs.length} chapters)`);
    if (failed.length > 0) {
        console.warn(`Warning: ${failed.length} chapter(s) could not be downloaded and are missing: ${failed.join(", ")}`);
    }

}

function fail(message) {
    throw new Error(message);
}

function isZip(buffer) {
    // Zip files start with "PK"
    return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

const naturalCompare = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

// All PDFs under dir, recursively, in natural order (2.pdf before 10.pdf).
async function findPdfs(dir) {
    const out = [];
    const entries = (await fs.readdir(dir, { withFileTypes: true }))
        .sort((a, b) => naturalCompare(a.name, b.name));
    for (const entry of entries) {
        const full = `${dir}/${entry.name}`;
        if (entry.isDirectory()) out.push(...await findPdfs(full));
        else if (entry.name.toLowerCase().endsWith(".pdf")) out.push(full);
    }
    return out;
}

function sanitizeFileName(name) {
    return String(name).replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").trim() || "book";
}
