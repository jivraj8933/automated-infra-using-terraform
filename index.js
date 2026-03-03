function cleanOutput(text) {

  let cleaned = text.replace(

    /\x1b\[[0-9;]*m/g, 
    ""
  );

  cleaned = cleaned.replace(
    /[\u{1F600}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F300}-\u{1F5FF}\u{1F900}-\u{1F9FF}\u{1FA70}-\u{1FAFF}\u{2000}-\u{206F}]/gu, 
    ""
  );
  return cleaned;
}

const express = require("express");
const { spawn } = require("child_process");
const cors = require("cors");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(cors());
app.use(express.json());

// Helper function to check if plan file exists in a given directory
const planFileExists = (cwd = "./") => {
  return fs.existsSync(path.join(cwd, "tfplan"));
};

// Helper function to remove plan file in a given directory
const removePlanFile = (cwd = "./") => {
  try {
    if (planFileExists(cwd)) {
      fs.unlinkSync(path.join(cwd, "tfplan"));
    }
  } catch (err) {
    console.log("Could not remove plan file:", err.message);
  }
};

// Check if terraform is available
const checkTerraform = () => {
  return new Promise((resolve) => {
    const child = spawn("terraform", ["version"], { stdio: 'pipe' });
    child.on("close", (code) => {
      resolve(code === 0);
    });
    child.on("error", () => {
      resolve(false);
    });
  });
};


// List available Terraform script folders
app.get("/terraform/scripts", (req, res) => {
  const scriptsDir = path.join(__dirname, "cloud_platforms");
  let scripts = [];
  try {
    scripts = fs.readdirSync(scriptsDir, { withFileTypes: true })
      .filter(dirent => dirent.isDirectory())
      .map(dirent => dirent.name);
  } catch (err) {
    return res.status(500).json({ error: "Could not read scripts directory" });
  }
  res.json({ scripts });
});

app.post("/terraform/:command", async (req, res) => {
  const { command } = req.params;
  const { script } = req.body;

  // Validate script folder
  const scriptsDir = path.join(__dirname, "cloud_platforms");
  let workingDir = path.resolve("./");
  if (script) {
    const candidate = path.join(scriptsDir, script);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      workingDir = candidate;
    } else {
      return res.status(400).json({ error: "Invalid script folder selected." });
    }
  }

  const terraformAvailable = await checkTerraform();
  if (!terraformAvailable) {
    res.status(500).json({ 
      error: "Terraform is not installed or not available in PATH. Please install Terraform first." 
    });
    return;
  }

  let args = [];
  let commandName = "";

  if (command === "init") {
    args = ["init", "-upgrade"];
    commandName = "terraform init";
    removePlanFile(workingDir);
  } else if (command === "validate") {
    args = ["validate"];
    commandName = "terraform validate";
  } else if (command === "plan") {
    args = ["plan", "-out=tfplan"];
    commandName = "terraform plan";
    removePlanFile(workingDir);
  } else if (command === "apply") {
    commandName = "terraform apply";
    if (planFileExists(workingDir)) {
      args = ["apply", "-auto-approve", "tfplan"];
    } else {
      args = ["apply", "-auto-approve"];
    }
  } else if (command === "destroy") {
    args = ["destroy", "-auto-approve"];
    commandName = "terraform destroy";
    removePlanFile(workingDir);
  } else {
    return res.status(400).json({ error: "Invalid command" });
  }

  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Transfer-Encoding", "chunked");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  console.log(`Executing: ${commandName}`);
  console.log(`Args: ${args.join(" ")}`);
  console.log(`Working directory: ${workingDir}`);

  res.write(`🚀 Starting: ${commandName}\n`);
  res.write(`Working directory: ${workingDir}\n`);
  res.write(`${"=".repeat(50)}\n`);

  const child = spawn("terraform", args, { 
    cwd: workingDir,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, TF_IN_AUTOMATION: 'true' },
    shell: true
  });

  let hasData = false;
  let finished = false;
  const timeout = setTimeout(() => {
    if (!finished && !child.killed) {
      console.log('Command timeout, killing process');
      child.kill('SIGTERM');
      res.write(`\n⚠️ Command timed out after 5 minutes\n`);
      res.end();
    }
  }, 300000);

  child.stdout.on("data", (data) => {
    hasData = true;
    const output = cleanOutput(data.toString());
    console.log("STDOUT:", output);
    res.write(output);
  });

  child.stderr.on("data", (data) => {
    hasData = true;
    const output = cleanOutput(data.toString());
    console.log("STDERR:", output);
    res.write(output);
  });

  child.on("error", (error) => {
    finished = true;
    clearTimeout(timeout);
    console.error("Process error:", error);
    res.write(`\n❌ Error spawning process: ${error.message}\n`);
    if (error.code === 'ENOENT') {
      res.write(`\n❌ Terraform command not found. Please ensure Terraform is installed and in your PATH.\n`);
    }
    res.end();
  });

  child.on("close", (code, signal) => {
    finished = true;
    clearTimeout(timeout);
    console.log(`Process exited with code ${code}, signal: ${signal}`);
    
    if (code === 0) {
      res.write(`\n✅ ${commandName} completed successfully (exit code ${code})\n`);
    } else if (code === null && signal) {
      res.write(`\n⚠️ ${commandName} was terminated by signal: ${signal}\n`);
    } else if (code === null) {
      res.write(`\n❌ ${commandName} process terminated unexpectedly\n`);
      if (!hasData) {
        res.write(`\n💡 No output received. This might indicate:\n`);
        res.write(`   - Terraform is not installed\n`);
        res.write(`   - Permission issues\n`);
        res.write(`   - Missing .tf files in current directory\n`);
      }
    } else {
      res.write(`\n❌ ${commandName} failed (exit code ${code})\n`);
      if (command === "apply") {
        removePlanFile(workingDir);
      }
    }
    res.end();
  });

  req.on('close', () => {
    console.log('Client disconnected, terminating terraform process');
    if (!child.killed) {
      child.kill('SIGTERM');
    }
  });
});


app.get("/health", (req, res) => {
  res.json({ 
    status: "OK", 
    timestamp: new Date().toISOString(),
  });
});

// Get current state endpoint (optionally for a script)
app.get("/terraform/state", (req, res) => {
  const { script } = req.query;
  let workingDir = path.resolve("./");
  if (script) {
    const scriptsDir = path.join(__dirname, "cloud_platforms");
    const candidate = path.join(scriptsDir, script);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      workingDir = candidate;
    }
  }
  res.json({
    planFileExists: planFileExists(workingDir),
    timestamp: new Date().toISOString()
  });
});

app.listen(3000, () =>
  console.log("🚀 Terraform API running on http://localhost:3000")
);