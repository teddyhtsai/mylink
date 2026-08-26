'use strict';

/**
 * Course catalogue. Prices live here (never on the page) so the amount an
 * invoice is issued for is always the server's number, not the browser's.
 */

const catalogue = require('./courses.json');

function getCourse(courseId) {
  return Object.prototype.hasOwnProperty.call(catalogue, courseId) ? catalogue[courseId] : null;
}

function listCourses() {
  return Object.values(catalogue);
}

module.exports = { getCourse, listCourses };
