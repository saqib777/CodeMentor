"""
Exercise content for CodeMentor.

Each exercise has a difficulty (Warm-up, Easy, Medium, Hard) and a topic. Correctness is checked
by exact stdout match (ignoring leading/trailing whitespace), so every prompt spells out the
exact output format it expects.

KNOWN SIMPLIFICATION: exact-output grading cannot tell a real solution from a hard-coded
print. Fine for learning, flagged so it isn't forgotten.
"""

EXERCISES = {
    "sum_loop": {
        "id": "sum_loop",
        "title": "Sum numbers 1 to 5",
        "difficulty": "Warm-up",
        "topic": "Loops",
        "concept": "for loops and accumulator variables",
        "prompt": (
            "Write code that prints the sum of numbers from 1 to 5 (inclusive) "
            "using a for loop. Only the final sum should be printed."
        ),
        "starter_code": "# Write your code below, then click Run.\n\n",
        "expected_stdout": "15",
    },
    "even_check": {
        "id": "even_check",
        "title": "Check if a number is even",
        "difficulty": "Warm-up",
        "topic": "Conditionals",
        "concept": "the modulo operator and if/else conditionals",
        "prompt": (
            "Write code that checks if the number 14 is even. "
            "Print 'even' if it is, or 'odd' if it is not."
        ),
        "starter_code": "# Write your code below, then click Run.\n\n",
        "expected_stdout": "even",
    },
    'fizzbuzz': {
        "id": 'fizzbuzz',
        "title": 'FizzBuzz',
        "difficulty": 'Easy',
        "topic": 'Loops and conditionals',
        "concept": 'loops with chained conditions, and why the order of the checks matters',
        "prompt": 'Print the numbers from 1 to 15, one per line. For multiples of 3 print Fizz instead of the number, for multiples of 5 print Buzz, and for multiples of both 3 and 5 print FizzBuzz.',
        "starter_code": """# Print 1 to 15 following the Fizz / Buzz / FizzBuzz rules

""",
        "expected_stdout": """1
2
Fizz
4
Buzz
Fizz
7
8
Fizz
Buzz
11
Fizz
13
14
FizzBuzz""",
    },
    'count_vowels': {
        "id": 'count_vowels',
        "title": 'Count the vowels',
        "difficulty": 'Easy',
        "topic": 'Strings',
        "concept": 'iterating over a string and case-insensitive comparison',
        "prompt": 'Count how many vowels (a, e, i, o, u - upper or lower case) the text below contains. Print only the number.',
        "starter_code": """text = "Programming is fun and challenging"

# Count the vowels in text and print the number

""",
        "expected_stdout": '9',
    },
    'reverse_words': {
        "id": 'reverse_words',
        "title": 'Reverse the word order',
        "difficulty": 'Easy',
        "topic": 'Strings and lists',
        "concept": 'split, list reversal and join',
        "prompt": 'Print the words of the sentence below in reverse order, separated by single spaces (the words themselves stay the same).',
        "starter_code": """sentence = "the quick brown fox jumps"

# Print the words in reverse order

""",
        "expected_stdout": 'jumps fox brown quick the',
    },
    'factorial': {
        "id": 'factorial',
        "title": 'Factorial without math',
        "difficulty": 'Easy',
        "topic": 'Loops',
        "concept": 'accumulator loops and building a result step by step',
        "prompt": 'Work out 10! (10 x 9 x 8 x ... x 1) with a loop - do not use the math module. Print it exactly like this: 10! = 3628800 (use your computed value, not a typed-in one).',
        "starter_code": """n = 10

# Compute n! with a loop and print it as: 10! = <value>

""",
        "expected_stdout": '10! = 3628800',
    },
    'palindromes': {
        "id": 'palindromes',
        "title": 'Palindrome checker',
        "difficulty": 'Medium',
        "topic": 'Strings',
        "concept": 'cleaning text (case, punctuation, spaces) before comparing it with its reverse',
        "prompt": "For each phrase below print the phrase, then ' -> ', then True or False depending on whether it reads the same backwards. Ignore upper/lower case, spaces and punctuation. Example line: level -> True",
        "starter_code": """phrases = ["level", "hello", "Racecar", "A man a plan a canal Panama", "python"]

# Print "<phrase> -> True/False" for each phrase

""",
        "expected_stdout": """level -> True
hello -> False
Racecar -> True
A man a plan a canal Panama -> True
python -> False""",
    },
    'primes_to_50': {
        "id": 'primes_to_50',
        "title": 'Primes up to 50',
        "difficulty": 'Medium',
        "topic": 'Loops and functions',
        "concept": 'nested loops and stopping early when a divisor is found',
        "prompt": 'Print every prime number from 2 up to 50 on ONE line, separated by single spaces.',
        "starter_code": """# Find the primes from 2 to 50 and print them on one line

""",
        "expected_stdout": '2 3 5 7 11 13 17 19 23 29 31 37 41 43 47',
    },
    'gcd_lcm': {
        "id": 'gcd_lcm',
        "title": 'GCD and LCM',
        "difficulty": 'Medium',
        "topic": 'Functions and algorithms',
        "concept": "Euclid's algorithm, and deriving one result from another",
        "prompt": "Without using math.gcd, write a function that finds the greatest common divisor using Euclid's algorithm. For 84 and 126 print two lines: GCD: <value> and LCM: <value>.",
        "starter_code": """a = 84
b = 126

# Print:
# GCD: <value>
# LCM: <value>

""",
        "expected_stdout": """GCD: 42
LCM: 252""",
    },
    'caesar': {
        "id": 'caesar',
        "title": 'Caesar cipher',
        "difficulty": 'Medium',
        "topic": 'Strings',
        "concept": 'character arithmetic with ord/chr, and wrapping around the alphabet',
        "prompt": 'Encrypt the message by shifting every letter 3 places forward (z wraps to c). Keep letter case and leave non-letters unchanged. Then decrypt the result back. Print two lines: Encrypted: <text> and Decrypted: <text>.',
        "starter_code": """message = "Hello, World!"
shift = 3

# Print:
# Encrypted: ...
# Decrypted: ...

""",
        "expected_stdout": """Encrypted: Khoor, Zruog!
Decrypted: Hello, World!""",
    },
    'word_frequency': {
        "id": 'word_frequency',
        "title": 'Word frequency',
        "difficulty": 'Medium',
        "topic": 'Dictionaries',
        "concept": 'counting with dictionaries and sorting by more than one key',
        "prompt": "Count how often each word appears. Print one line per word as '<word>: <count>', ordered by count (highest first) and, when counts tie, alphabetically.",
        "starter_code": """text = "the cat and the hat and the bat"

# Print "<word>: <count>" lines, most frequent first, ties alphabetical

""",
        "expected_stdout": """the: 3
and: 2
bat: 1
cat: 1
hat: 1""",
    },
    'binary_search': {
        "id": 'binary_search',
        "title": 'Binary search',
        "difficulty": 'Medium',
        "topic": 'Algorithms',
        "concept": 'halving a sorted search range with low / high / mid pointers',
        "prompt": "Write a binary search function (no list.index, no 'in' operator on the list). Search the sorted list for 23 and for 40 and print '23 found at index <i>' or '40 not found'.",
        "starter_code": """numbers = [2, 5, 8, 12, 16, 23, 38, 56, 72, 91]

# Search for 23, then 40, using binary search
# Print: <target> found at index <i>   or   <target> not found

""",
        "expected_stdout": """23 found at index 5
40 not found""",
    },
    'two_sum_pairs': {
        "id": 'two_sum_pairs',
        "title": 'Pairs that add up',
        "difficulty": 'Medium',
        "topic": 'Lists and dictionaries',
        "concept": 'avoiding a slow double loop by remembering what you have already seen',
        "prompt": 'Find every pair of positions (i, j) with i < j whose values add up to the target. Print each pair as (i, j), one per line, ordered by i then j.',
        "starter_code": """nums = [2, 7, 11, 15, 3, 6]
target = 9

# Print each matching index pair as (i, j)

""",
        "expected_stdout": """(0, 1)
(4, 5)""",
    },
    'fib_fast': {
        "id": 'fib_fast',
        "title": 'Fast Fibonacci',
        "difficulty": 'Medium',
        "topic": 'Recursion and efficiency',
        "concept": 'memoization - why naive recursion explodes and how remembering results fixes it',
        "prompt": 'Write a function fib(n) with fib(0) = 0, fib(1) = 1 and fib(n) = fib(n-1) + fib(n-2). Print fib(50). A plain recursive version would take hours, so make it efficient.',
        "starter_code": """# Write fib(n), then print fib(50)

""",
        "expected_stdout": '12586269025',
    },
    'bubble_passes': {
        "id": 'bubble_passes',
        "title": 'Bubble sort, pass by pass',
        "difficulty": 'Medium',
        "topic": 'Sorting',
        "concept": 'adjacent swaps, and stopping as soon as a full pass makes no swap',
        "prompt": 'Sort the list with bubble sort (do not use sort() or sorted()). After every pass in which at least one swap happened, print the list. Stop once a pass makes no swaps (that last pass is not printed).',
        "starter_code": """data = [64, 34, 25, 12, 22, 11, 90]

# Bubble sort, printing the list after each pass that swapped something

""",
        "expected_stdout": """[34, 25, 12, 22, 11, 64, 90]
[25, 12, 22, 11, 34, 64, 90]
[12, 22, 11, 25, 34, 64, 90]
[12, 11, 22, 25, 34, 64, 90]
[11, 12, 22, 25, 34, 64, 90]""",
    },
    'anagram_groups': {
        "id": 'anagram_groups',
        "title": 'Group the anagrams',
        "difficulty": 'Hard',
        "topic": 'Dictionaries and sorting',
        "concept": 'choosing a canonical key so that anagrams land in the same bucket',
        "prompt": "Group words that are anagrams of each other. Print one line per group with the words sorted alphabetically and separated by spaces; order the lines by each group's first word.",
        "starter_code": """words = ["listen", "silent", "enlist", "google", "gogole", "cat", "act", "tac"]

# Print one line per anagram group

""",
        "expected_stdout": """act cat tac
enlist listen silent
gogole google""",
    },
    'roman_numerals': {
        "id": 'roman_numerals',
        "title": 'Roman numerals',
        "difficulty": 'Hard',
        "topic": 'Algorithms',
        "concept": 'greedy conversion using a table that includes the subtractive pairs (IV, IX, XL ...)',
        "prompt": "Convert each number to a Roman numeral and print it as '<number> -> <numeral>'.",
        "starter_code": """numbers = [1994, 2024, 49, 3888]

# Print "<number> -> <roman numeral>" for each number

""",
        "expected_stdout": """1994 -> MCMXCIV
2024 -> MMXXIV
49 -> XLIX
3888 -> MMMDCCCLXXXVIII""",
    },
    'balanced_brackets': {
        "id": 'balanced_brackets',
        "title": 'Balanced brackets',
        "difficulty": 'Hard',
        "topic": 'Stacks',
        "concept": 'using a stack to match every closing bracket with the most recent opening one',
        "prompt": "For each string print '<string> -> balanced' or '<string> -> unbalanced'. A string is balanced when every (, [ and { is closed by the matching bracket in the right order.",
        "starter_code": """tests = ["{[()]}", "([)]", "((()))", "{[}", "(()"]

# Print "<string> -> balanced" or "<string> -> unbalanced" for each

""",
        "expected_stdout": """{[()]} -> balanced
([)] -> unbalanced
((())) -> balanced
{[} -> unbalanced
(() -> unbalanced""",
    },
    'flatten_nested': {
        "id": 'flatten_nested',
        "title": 'Flatten a nested list',
        "difficulty": 'Hard',
        "topic": 'Recursion',
        "concept": 'recursion on data of unknown depth',
        "prompt": 'Write a function that flattens a list nested to any depth (no libraries) and print the flat list. Expected format: [1, 2, 3, 4, 5, 6, 7, 8]',
        "starter_code": """nested = [1, [2, [3, [4, 5]], 6], [[7]], 8]

# Flatten it recursively and print the flat list

""",
        "expected_stdout": '[1, 2, 3, 4, 5, 6, 7, 8]',
    },
    'spiral_matrix': {
        "id": 'spiral_matrix',
        "title": 'Spiral matrix',
        "difficulty": 'Hard',
        "topic": '2D lists',
        "concept": 'walking a grid with direction changes and boundary checks',
        "prompt": 'Build a 4 x 4 grid filled with 1..16 in a clockwise spiral starting at the top-left corner, then print it row by row with the numbers separated by single spaces.',
        "starter_code": """n = 4

# Fill an n x n grid with 1..n*n in a clockwise spiral and print each row

""",
        "expected_stdout": """1 2 3 4
12 13 14 5
11 16 15 6
10 9 8 7""",
    },
    'bank_account': {
        "id": 'bank_account',
        "title": 'BankAccount class',
        "difficulty": 'Hard',
        "topic": 'Classes and exceptions',
        "concept": 'classes, instance state, and raising / catching an exception',
        "prompt": "Write a class BankAccount(owner, balance=0) with deposit(amount) and withdraw(amount). withdraw raises ValueError('Insufficient funds') when amount is more than the balance. The account also counts its successful transactions. Then: create an account for 'Sam' with 100, deposit 500, print 'Balance: <balance>', try to withdraw 1000 (catch the error and print 'Error: ' followed by its message), withdraw 250, print the balance again, and finally print 'Transactions: <count>'.",
        "starter_code": """# Write the BankAccount class, then run the steps from the instructions

""",
        "expected_stdout": """Balance: 600
Error: Insufficient funds
Balance: 350
Transactions: 2""",
    },
    'collatz_longest': {
        "id": 'collatz_longest',
        "title": 'Longest Collatz chain',
        "difficulty": 'Hard',
        "topic": 'Loops and functions',
        "concept": 'a while loop with two branches, plus tracking a maximum across many runs',
        "prompt": "From a number n, repeat: if n is even halve it, otherwise do 3n + 1, until n reaches 1. The 'steps' of a start value is how many repetitions that takes. Among the start values 1 to 29, find the one with the most steps and print 'Start: <n>, Steps: <steps>'.",
        "starter_code": """# Find the start value below 30 with the longest Collatz chain

""",
        "expected_stdout": 'Start: 27, Steps: 111',
    },
}
