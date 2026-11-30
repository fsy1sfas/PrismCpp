const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const welcomeFile = 'welcome.cpp';
const welcomeTemplate = path.join(__dirname, '../../workspace', welcomeFile);

// SHA-256 of the original v1.1.0–v1.1.1 templates with LF line endings.
const retiredExamples = {
  '01_welcome_playground.cpp': '6181f2f488bea371876d1a0118bb58a0c0e5394c2057bddffc63300414c1fc18',
  '02_oop_raii_review.cpp': '79818e9d754b3a4d8ec41c4f521cd4fb499a47441bbfa5e7421618b141e55e5c',
  '03_templates_concepts.cpp': '1bc0e1c61c5972cf7103f7ec68c19f8f94ee3446da7c7e9058d17e5a606b7e8b',
  '04_smart_pointers.cpp': '78587322c7f3dccc9e49adb1cc4a6fd2ce09a91e1f156236d51b9c5127ccf857',
  '05_move_semantics_lambda.cpp': '16ebd59e84b34b6a4d3984381d9dc3eb564b77164a7d1253c93422061dd44162',
  '06_mini_rpg_ecs.cpp': '011f05d222f7675c04b76fabdf3505b578d141e91af71bd54cd55561c4a1580c',
  '07_python_playground.py': '6c4a7babdd70cdc26539a6b31d9f0baa53562b1936b3b251a122015ba6773088',
  '08_node_playground.js': '177e9aeeebce9a00275c4a421385ca9cfd0c0a0c69f738ec94bb6cf795e1f9c5',
};

function seedWelcome(dir) {
  try {
    fs.copyFileSync(welcomeTemplate, path.join(dir, welcomeFile), fs.constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

function prepareStarterWorkspace(dir, seed) {
  if (seed) fs.mkdirSync(dir, { recursive: true });
  if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
  if (seed) seedWelcome(dir);

  for (const [name, expectedHash] of Object.entries(retiredExamples)) {
    const file = path.join(dir, name);
    // Skip links, user-created files, and examples the user edited.
    try {
      if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
      const contents = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
      if (createHash('sha256').update(contents).digest('hex') !== expectedHash) continue;
      if (name === '01_welcome_playground.cpp') seedWelcome(dir);
      fs.unlinkSync(file);
    } catch (error) {
      // Keep the editor usable if a former example is locked or already gone.
      if (!['ENOENT', 'EACCES', 'EPERM', 'EBUSY'].includes(error.code)) throw error;
    }
  }
}

module.exports = { prepareStarterWorkspace };
