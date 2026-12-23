/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Shared security constants for weak / prohibited PIN checks.
 */

export const WEAK_PINS: readonly string[] = [
  "1234",
  "0423",
  // Repeated-digit 4-digit PINs
  "0000",
  "1111",
  "2222",
  "3333",
  "4444",
  "5555",
  "6666",
  "7777",
  "8888",
  "9999",
  // Repeated-digit 5-digit PINs
  "00000",
  "11111",
  "22222",
  "33333",
  "44444",
  "55555",
  "66666",
  "77777",
  "88888",
  "99999",
  // Repeated-digit 6-digit PINs
  "000000",
  "111111",
  "222222",
  "333333",
  "444444",
  "555555",
  "666666",
  "777777",
  "888888",
  "999999",
];
