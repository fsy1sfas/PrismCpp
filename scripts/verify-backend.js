const path = require('path');
const fs = require('fs');
const os = require('os');
const compiler = require('../src/main/compiler');

async function run() {
  console.log('1) Detecting compiler...');
  const info = await compiler.detectCompiler();
  console.log('   Compiler:', info);
  if (!info.available) throw new Error('No compiler detected');

  console.log('2) Compiling welcome.cpp (C++20)...');
  const welcomeCpp = path.join(__dirname, '../workspace/welcome.cpp');
  const okRes = await compiler.compileCpp({ filePath: welcomeCpp, cppStd: 'c++20' });
  console.log(`   Compile success=${okRes.success}, duration=${okRes.durationMs}ms, diagnostics=${okRes.diagnostics.length}`);
  if (!okRes.success || !okRes.exePath) {
    throw new Error('Expected welcome cpp to compile cleanly:\n' + okRes.rawOutput);
  }

  console.log('3) Executing compiled binary...');
  const stdout = await new Promise((resolve) => {
    let out = '';
    compiler.runCompiledExe({
      exePath: okRes.exePath,
      cwd: path.dirname(welcomeCpp),
      onStdout: (d) => (out += d),
      onStderr: (d) => (out += d),
      onExit: () => resolve(out),
    });
  });
  console.log('   Program output:\n' + stdout.trim());
  if (stdout.trim() !== 'Welcome to PrismCpp, a C++ practice editor.') {
    throw new Error('Unexpected program output');
  }

  console.log('4) Testing intentional C++ compile error & diagnostic parser...');
  const badPath = path.join(os.tmpdir(), 'prism_test_bad.cpp');
  fs.writeFileSync(
    badPath,
    '#include <vector>\n#include <string>\nint main() {\n    std::vector<int> broken = "hello_error";\n    return 0;\n}\n',
    'utf8'
  );
  const errRes = await compiler.compileCpp({ filePath: badPath, cppStd: 'c++20' });
  console.log(`   Error test success=${errRes.success}, diagnostics=`, errRes.diagnostics);
  if (errRes.success || errRes.diagnostics.length === 0 || errRes.diagnostics[0].line !== 4) {
    throw new Error('Expected parsed error on line 4');
  }

  console.log('\nALL BACKEND COMPILER & RUNNER CHECKS PASSED!');
}

run().catch((err) => {
  console.error('VERIFY FAILED:', err);
  process.exit(1);
});
